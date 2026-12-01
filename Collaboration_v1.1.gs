/**
 * Overseas coauthors add-on with a local fallback for unmatched ROR addresses.
 * Add this file beside Code.gs in the SAME spreadsheet-bound Apps Script project.
 * Run updateOverseasCollaborations manually after importing researchmap papers.
 * No changes to Code.gs, existing menus, triggers, credentials or SNS state.
 *
 * Scope: papers published in the rolling last five years; affiliations REPORTED
 * FOR THAT PAPER. A Japanese affiliation excludes the entire author on that paper.
 * Missing/unresolved affiliations go to Collaboration_Checks, not the results.
 * OVERSEAS_REPORTED describes available metadata, not proof of all appointments
 * or physical residence. No affiliation inference by name, nationality or Gemini.
 * APIs: Crossref + PubMed E-utilities (paper metadata), ROR v2 (institutions).
 * No API key is required. Optional contact email is blank for portable sharing.
 */
var ARC_COLLAB_CONFIG = {
  memberSheet: 'test',
  paperSheet: 'published_papers',
  resultSheet: 'Collaboration',
  checkSheet: 'Collaboration_Checks',
  cacheSheet: '_Collaboration_Cache',
  years: 5,
  memberIds: [], // Empty = all members. Optional researchmap IDs, preserving case.
  memberNameAliases: {}, // Optional {researchmap_id: ['Full English Name']}.
  contactEmail: '', // Optional real contact address for Crossref's polite pool.
  maxCrossrefRequests: 20,
  maxRorRequests: 22,
  enablePubMed: true,
  maxPubMedRequests: 40, // ESearch and EFetch share this per-run budget.
  maxRunMilliseconds: 210000,
  crossrefIntervalMilliseconds: 1100,
  rorIntervalMilliseconds: 6500,
  pubmedIntervalMilliseconds: 1100,
  successfulCacheDays: 90,
  failedCacheHours: 24
};

var ARC_COLLAB_RESULT_HEADERS_ = [
  'Researcher','researchmap ID','Overseas Coauthor','ORCID','Institution / University',
  'Country / Region','Country Code','Original Affiliation','ROR','Publication Date',
  'Paper Title','Journal','DOI','Paper URL','Assessment Basis','Review Status',
  'Metadata Retrieved At','Author Position'
];
// H-N move to C-I; the original C-G move to J-N. Internal paper logic is unchanged.
var ARC_COLLAB_RESULT_COLUMN_ORDER_ = [0,1,7,8,9,10,11,12,13,2,3,4,5,6,14,15,16,17];
var ARC_COLLAB_CHECK_HEADERS_ = [
  'Researcher','researchmap ID','Publication Date','Paper Title','DOI','Author','ORCID',
  'Status','Notes','Original Affiliations','Source URL','Metadata Retrieved At'
];
var ARC_COLLAB_LEGACY_RESULT_HEADERS_ = [
  '名单内研究者','researchmap ID','发表日期','论文标题','期刊','DOI','论文链接',
  '海外合作者','ORCID','机构／大学','国家／地区','国家代码','机构原文','ROR',
  '判定依据','核验状态','资料查询时间','论文作者序号'
];
var ARC_COLLAB_LEGACY_CHECK_HEADERS_ = [
  '名单内研究者','researchmap ID','发表日期','论文标题','DOI','作者','ORCID',
  '状态','说明','作者机构原文','查询来源','资料查询时间'
];
var ARC_COLLAB_CACHE_HEADERS_ = [
  'kind','key','status','fetched_at','next_retry_at','data_json','last_error','last_attempt_at'
];

/** Entry point. Main results are incremental: retain existing rows, insert missing keys only. */
function updateOverseasCollaborations() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) throw Error('Another script is running. Please try again after it finishes.');
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) throw Error('Open this script from its Google Sheet: Extensions > Apps Script.');
    var cfg = ARC_COLLAB_CONFIG, input = arcCollabInput_(ss, cfg);
    arcCollabPrepareLayouts_(ss,cfg);
    var ctx = arcCollabContext_(ss, cfg), results = [], checks = input.checks.slice();
    input.jobs.forEach(function(job) {
      var metadata = arcCollabEnrichedPaper_(job,ctx);
      job.sourceUrls=metadata.sourceUrls||[];
      (metadata.notices||[]).forEach(function(notice){
        checks.push(arcCollabCheck_(job,null,notice.status,notice.reason,'',metadata.fetchedAt));
      });
      if(metadata.skipCorrection){
        ctx.savedRows.forEach(function(row,i){
          if(row[1]===job.member.id&&arcCollabDoi_(row[12])===job.doi)ctx.savedReviewRows[i+2]=true;
        });
        return;
      }
      if (!metadata.data) {
        checks.push(arcCollabCheck_(job,null,metadata.status,metadata.error || 'Run again to continue pending queries.','',metadata.fetchedAt));
        return;
      }
      var paper = metadata.data;
      if (!paper.authors.length) {
        checks.push(arcCollabCheck_(job,null,'NO_AUTHORS','No author list is available from the queried metadata sources.','',metadata.fetchedAt));
        return;
      }
      paper.authors.forEach(function(author, index) {
        var rosterMatch = input.memberNames[arcCollabPersonKey_(author.name)];
        if (rosterMatch) {
          checks.push(arcCollabCheck_(job,author,'ROSTER_NAME_MATCH',
            'Name matches a listed member; excluded pending identity verification.',arcCollabRawAffiliations_(author),metadata.fetchedAt));
          return;
        }
        var assessed = arcCollabAuthor_(author,ctx);
        if (assessed.status !== 'OVERSEAS_REPORTED') {
          checks.push(arcCollabCheck_(job,author,assessed.status,assessed.reason,
            arcCollabRawAffiliations_(author),metadata.fetchedAt));
          var historicalIssue=assessed.status==='EXCLUDED_JAPAN'||
            /PUBMED_(?:AUTHOR_MATCH|AUTHOR_LIST|CORRECTION|AUTHOR|COLLECTIVE_AUTHOR)_REVIEW/.test(author.reviewStatus||'');
          var savedMatch=false;
          if(historicalIssue)ctx.savedRows.forEach(function(row,i){
            if(arcCollabSavedAuthor_(row,job,author)){savedMatch=true;ctx.savedReviewRows[i+2]=true;}
          });
          if(savedMatch)
            checks.push(arcCollabCheck_(job,author,'SAVED_RESULT_REVIEW',
              'A saved result has new exclusion/review evidence. Its historical cells were retained; verify it before reuse.',
              arcCollabRawAffiliations_(author),metadata.fetchedAt));
          return;
        }
        assessed.affiliations.forEach(function(affiliation) {
          results.push({memberOrder:job.memberOrder, date:job.dateSort, doi:job.doi, author:index,
            values:[job.member.name,job.member.id,job.date,job.title || paper.title,job.journal || paper.journal,
              job.doi,'https://doi.org/'+job.doi,author.name,author.orcid,affiliation.name,
              affiliation.country,affiliation.code,affiliation.raw,affiliation.ror,
              'Paper-reported affiliations; '+(author.metadataSources||['Crossref']).join(' + ')+' + '+
                (affiliation.method==='PAPER_ADDRESS_COUNTRY'?'Country explicitly stated in paper address':'ROR'),
              metadata.stale || assessed.stale ? 'OVERSEAS_REPORTED_STALE' : 'OVERSEAS_REPORTED',
              metadata.fetchedAt,index+1]});
        });
      });
    });
    results.sort(function(a,b) {
      return a.memberOrder-b.memberOrder || b.date.localeCompare(a.date) || a.doi.localeCompare(b.doi) ||
        a.author-b.author || String(a.values[9]).localeCompare(String(b.values[9]));
    });
    var memberOrder = {};
    input.members.forEach(function(m,i){memberOrder[m.id]=i;});
    arcCollabSaveCache_(ctx);
    var savedReviewCount=arcCollabMarkSavedReviews_(ss,cfg,ctx);
    var added=arcCollabAppendResults_(ss,cfg,results.map(function(r){
      return ARC_COLLAB_RESULT_COLUMN_ORDER_.map(function(index){return r.values[index];});
    }),memberOrder,
      'New papers: rolling '+cfg.years+' years ending '+input.today+'. Existing records are retained; '+
      'only missing researcher/DOI/author/institution records are inserted. One row per institution. '+
      'OVERSEAS_REPORTED describes paper-reported affiliations, not unreported appointments or residence.');
    checks=arcCollabUniqueChecks_(checks);
    var perMember=input.members.map(function(member){
      var records=checks.filter(function(row){return row[1]===member.id;}),counts={};
      records.forEach(function(row){counts[row[7]]=(counts[row[7]]||0)+1;});
      var summary={name:member.name,id:member.id,papers:input.jobs.filter(function(j){return j.member.id===member.id;}).length,
        addedRows:added.byMember[member.id]||0,totalRows:added.totals[member.id]||0,
        pending:records.filter(function(row){return /PENDING/.test(row[7]);}).length,
        excludedJapan:counts.EXCLUDED_JAPAN||0,missingAffiliations:counts.MISSING_AFFILIATIONS||0,
        affiliationReview:counts.AFFILIATION_REVIEW||0};
      checks.push(arcCollabCheck_({member:member,date:'',title:'',doi:''},null,'RESEARCHER_SUMMARY',
        'Papers in scope: '+summary.papers+'; new institution rows: '+summary.addedRows+
        '; saved institution rows: '+summary.totalRows+'; pending: '+summary.pending+
        '; excluded Japanese-affiliated author records: '+summary.excludedJapan+
        '; missing affiliations: '+summary.missingAffiliations+'; affiliation review: '+summary.affiliationReview+
        '. Zero new rows can mean no confirmed overseas affiliations, not an execution failure.','',new Date().toISOString()));
      return summary;
    });
    checks.sort(function(a,b) {
      return (memberOrder[a[1]] || 0)-(memberOrder[b[1]] || 0) ||
        String(b[2]).localeCompare(String(a[2])) || String(a[4]).localeCompare(String(b[4])) || String(a[5]).localeCompare(String(b[5]));
    });
    arcCollabWrite_(ss,cfg.checkSheet,ARC_COLLAB_CHECK_HEADERS_,checks,
      'Current diagnostics (not an append-only history); one RESEARCHER_SUMMARY per member. '+
      'Japanese-affiliated exclusions, missing affiliations and pending requests are not overseas results. '+
      'If PENDING appears, rerun updateOverseasCollaborations; completed queries are cached. '+
      'These rows are not included in the overseas results.');
    var report = {members:input.members.length,papers:input.jobs.length,institutionRows:added.total,
      existingRows:added.existing,addedRows:added.added,savedRowsFlaggedForReview:savedReviewCount,perMember:perMember,
      checkRows:checks.length,crossrefRequests:ctx.count.CROSSREF,rorRequests:ctx.count.ROR,pubmedRequests:ctx.count.PUBMED,
      from:input.cutoff,to:input.today,
      pending:checks.filter(function(r){return /PENDING/.test(r[7]);}).length};
    Logger.log(JSON.stringify(report));
    ss.toast('New rows: '+report.addedRows+'; saved overseas rows: '+report.institutionRows+'; checks: '+report.checkRows+
      '; pending: '+report.pending+'. See Collaboration / Collaboration_Checks.','Coauthor analysis',10);
    return report;
  } finally {lock.releaseLock();}
}

/** Reads input only. Does not call external APIs or change existing sheets. */
function checkOverseasCollaborationInput() {
  var ss=SpreadsheetApp.getActiveSpreadsheet(),input=arcCollabInput_(ss,ARC_COLLAB_CONFIG);
  var report={members:input.members.map(function(m){return {name:m.name,id:m.id};}),
    eligiblePaperMemberPairs:input.jobs.length,inputChecks:input.checks.length,from:input.cutoff,to:input.today};
  Logger.log(JSON.stringify(report));
  return report;
}

function arcCollabText_(v) {return v === null || v === undefined ? '' : String(v).trim();}
function arcCollabUnique_(values) {
  var seen=Object.create(null);
  return values.filter(function(v){if(!v || seen[v])return false;seen[v]=true;return true;});
}
function arcCollabPersonKey_(name) {
  return arcCollabText_(name).normalize('NFKC').toLowerCase().replace(/[.,]/g,' ').replace(/\s+/g,' ').trim();
}
function arcCollabDoi_(value) {
  var doi=arcCollabText_(value).replace(/^doi\s*:\s*/i,'').replace(/^https?:\/\/(?:dx\.)?doi\.org\//i,'');
  return /^10\.\d{4,9}\/[^\s]+$/i.test(doi) ? doi.toLowerCase() : '';
}
function arcCollabDate_(value) {
  // Google Sheets may return a date-formatted cell as Date or as a serial day.
  if(typeof value==='number'&&Number.isFinite(value)&&value>=20000&&value<=100000)
    value=new Date(Date.UTC(1899,11,30)+Math.floor(value)*86400000).toISOString().slice(0,10);
  if (value instanceof Date && !isNaN(value.getTime())) {
    value=Utilities.formatDate(value,'Asia/Tokyo','yyyy-MM-dd');
  }
  var text=arcCollabText_(value),match=/^(\d{4})(?:[-/](\d{1,2})(?:[-/](\d{1,2}))?)?$/.exec(text);
  if(!match)return null;
  var y=Number(match[1]),m=match[2]?Number(match[2]):1,d=match[3]?Number(match[3]):1;
  var earliest=new Date(Date.UTC(y,m-1,d));
  if(earliest.getUTCFullYear()!==y || earliest.getUTCMonth()!==m-1 || earliest.getUTCDate()!==d)return null;
  var last=match[3]?earliest:match[2]?new Date(Date.UTC(y,m,0)):new Date(Date.UTC(y,11,31));
  return {text:match[1]+(match[2]?'-'+('0'+m).slice(-2):'')+(match[3]?'-'+('0'+d).slice(-2):''),
    first:earliest.toISOString().slice(0,10),last:last.toISOString().slice(0,10)};
}
function arcCollabWindow_(today,years) {
  var p=today.split('-').map(Number),lastDay=new Date(Date.UTC(p[0]-years,p[1],0)).getUTCDate();
  return [p[0]-years,('0'+p[1]).slice(-2),('0'+Math.min(p[2],lastDay)).slice(-2)].join('-');
}
function arcCollabColumns_(headers) {
  var columns=Object.create(null);
  headers.forEach(function(h,i){h=arcCollabText_(h).replace(/^\uFEFF/,'');if(h){
    if(columns[h]!==undefined)throw Error('Duplicate source header: '+h);columns[h]=i;
  }});
  return columns;
}
function arcCollabMemberId_(id,link,rowNumber) {
  id=arcCollabText_(id);link=arcCollabText_(link);
  if(link){
    var m=/^https?:\/\/(?:www\.)?researchmap\.jp\/([^/?#]+)\/?(?:[?#][^\s]*)?$/i.exec(link);
    if(!m)throw Error('test row '+rowNumber+': invalid researchmap profile URL.');
    var fromLink;try{fromLink=decodeURIComponent(m[1]);}catch(e){throw Error('Invalid researchmap URL encoding.');}
    if(id&&id!==fromLink)throw Error('test row '+rowNumber+': rm_id conflicts with rm_link.');
    id=id||fromLink;
  }
  if(id&&!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(id))throw Error('test row '+rowNumber+': invalid researchmap ID.');
  return id;
}
function arcCollabSourceProfile_(value) {
  var match=/^https:\/\/api\.researchmap\.jp\/([^/?#]+)\/published_papers\/[^/?#]+\/?(?:[?#].*)?$/.exec(arcCollabText_(value));
  if(!match)return '';
  var id;try{id=decodeURIComponent(match[1]);}catch(e){return '';}
  return /^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(id)?id:'';
}
function arcCollabMembers_(sheet,cfg) {
  if(!sheet||sheet.getLastRow()<2)throw Error('Fill the test member sheet before running this add-on.');
  var range=sheet.getDataRange(),values=range.getValues(),c=arcCollabColumns_(values[0]);
  var nameColumn=c['氏名']===undefined?c.researcher_name:c['氏名'];
  var idColumn=c.rm_id===undefined?c.researcher_id:c.rm_id;
  if(nameColumn===undefined||(idColumn===undefined&&c.rm_link===undefined))throw Error('test needs 氏名 and rm_id/rm_link (or researcher_name/researcher_id).');
  var rich=c.rm_link===undefined?null:range.getRichTextValues(),seen=Object.create(null),members=[];
  values.slice(1).forEach(function(row,index){
    var id=idColumn===undefined?'':arcCollabText_(row[idColumn]);
    var link=c.rm_link===undefined?'':arcCollabText_(row[c.rm_link]);
    if(link&&!/^https?:\/\//i.test(link)&&rich&&rich[index+1]&&rich[index+1][c.rm_link])link=rich[index+1][c.rm_link].getLinkUrl()||link;
    if(!id&&!link)return;
    id=arcCollabMemberId_(id,link,index+2);
    var name=arcCollabText_(row[nameColumn]);
    if(!name)throw Error('test row '+(index+2)+': member name is missing.');
    if(seen[id])throw Error('Duplicate member ID in test: '+id);
    seen[id]=true;
    members.push({id:id,name:name});
  });
  if(cfg.memberIds.length){
    cfg.memberIds.forEach(function(id){if(!seen[id])throw Error('Configured member ID is not in test: '+id);});
  }
  if(!members.length)throw Error('No valid members found in test.');
  return members;
}
function arcCollabInput_(ss,cfg) {
  if(!ss)throw Error('This add-on must run from its bound spreadsheet.');
  var allMembers=arcCollabMembers_(ss.getSheetByName(cfg.memberSheet),cfg);
  var members=allMembers.filter(function(m){return !cfg.memberIds.length||cfg.memberIds.indexOf(m.id)>=0;});
  var byId=Object.create(null),names=Object.create(null);
  allMembers.forEach(function(m){
    [m.name].concat(cfg.memberNameAliases[m.id]||[]).forEach(function(name){names[arcCollabPersonKey_(name)]=true;});
  });
  members.forEach(function(m,i){byId[m.id]={member:m,order:i};});
  var sheet=ss.getSheetByName(cfg.paperSheet);
  if(!sheet||sheet.getLastRow()<2)throw Error('No paper data. Run the original researchmap importer first.');
  var values=sheet.getDataRange().getValues(),c=arcCollabColumns_(values[0]);
  ['researcher_id','publication_date','identifiers.doi'].forEach(function(h){if(c[h]===undefined)throw Error('published_papers is missing '+h);});
  if(c['paper_title.en']===undefined&&c['paper_title.ja']===undefined)throw Error('published_papers is missing paper_title.en/ja.');
  var today=Utilities.formatDate(new Date(),ss.getSpreadsheetTimeZone()||'Asia/Tokyo','yyyy-MM-dd');
  var cutoff=arcCollabWindow_(today,cfg.years),jobs=Object.create(null),checks=[],matched=0;
  function cell(row,h){return c[h]===undefined?'':row[c[h]];}
  values.slice(1).forEach(function(row,index){
    var owner=byId[arcCollabText_(cell(row,'researcher_id'))];
    var canonicalOwner=byId[arcCollabSourceProfile_(cell(row,'@id'))];
    if(owner&&canonicalOwner&&owner.member.id!==canonicalOwner.member.id){
      matched++;
      checks.push(arcCollabCheck_({member:owner.member,date:arcCollabText_(cell(row,'publication_date')),
        title:arcCollabText_(cell(row,'paper_title.en'))||arcCollabText_(cell(row,'paper_title.ja')),doi:''},
        null,'SOURCE_MEMBER_CONFLICT','Source row '+(index+2)+': researcher_id and the official paper URL identify different listed members.','',''));
      return;
    }
    // Exact official URL identity is allowed; do not fold profile IDs to lowercase.
    owner=owner||canonicalOwner;
    if(!owner)return;
    matched++;
    var job={member:owner.member,memberOrder:owner.order,date:arcCollabText_(cell(row,'publication_date')),
      title:arcCollabText_(cell(row,'paper_title.en'))||arcCollabText_(cell(row,'paper_title.ja')),
      journal:arcCollabText_(cell(row,'publication_name.en'))||arcCollabText_(cell(row,'publication_name.ja')),doi:''};
    var date=arcCollabDate_(cell(row,'publication_date'));
    if(!date){checks.push(arcCollabCheck_(job,null,'INVALID_PUBLICATION_DATE','Source row '+(index+2)+': date missing or invalid.','',''));return;}
    job.date=date.text;job.dateSort=date.first;
    if(date.last<cutoff||date.first>today)return;
    if(date.first<cutoff || date.last>today){checks.push(arcCollabCheck_(job,null,'DATE_BOUNDARY_REVIEW','Year/month is insufficient to decide the five-year or future-date boundary.','',''));return;}
    var raw=cell(row,'identifiers.doi'),dois;
    try{dois=Array.isArray(raw)?raw:arcCollabText_(raw).charAt(0)==='['?JSON.parse(raw):raw?[raw]:[];}
    catch(e){checks.push(arcCollabCheck_(job,null,'INVALID_DOI','Malformed DOI array.','',''));return;}
    if(!Array.isArray(dois)||dois.some(function(d){return !arcCollabDoi_(d);})){checks.push(arcCollabCheck_(job,null,'INVALID_DOI','Invalid DOI in source row '+(index+2)+'.','',''));return;}
    dois=arcCollabUnique_(dois.map(arcCollabDoi_));
    if(dois.length!==1){checks.push(arcCollabCheck_(job,null,dois.length?'MULTIPLE_DOIS':'NO_DOI','One unambiguous DOI is needed for this paper.','',''));return;}
    var rawPmids=cell(row,'identifiers.pm_id'),pmids=[];
    try{pmids=Array.isArray(rawPmids)?rawPmids:arcCollabText_(rawPmids).charAt(0)==='['?JSON.parse(rawPmids):rawPmids?[rawPmids]:[];}catch(e){pmids=[];}
    job.pmids=arcCollabUnique_((Array.isArray(pmids)?pmids:[]).map(arcCollabText_).filter(function(id){return /^[1-9]\d*$/.test(id);}));
    job.doi=dois[0];var key=JSON.stringify([job.member.id,job.doi]);
    if(jobs[key]&&jobs[key].date!==job.date){jobs[key].conflict=true;return;}
    if(!jobs[key])jobs[key]=job;
    else jobs[key].pmids=arcCollabUnique_((jobs[key].pmids||[]).concat(job.pmids));
  });
  if(!matched)throw Error('No published_papers rows match the selected test member IDs. Run the original importer first.');
  var list=Object.keys(jobs).map(function(key){return jobs[key];}).filter(function(job){
    if(!job.conflict)return true;
    checks.push(arcCollabCheck_(job,null,'SOURCE_DATE_CONFLICT','Duplicate DOI has conflicting source publication dates.','',''));return false;
  });
  list.sort(function(a,b){return a.memberOrder-b.memberOrder||b.dateSort.localeCompare(a.dateSort)||a.doi.localeCompare(b.doi);});
  return {members:members,memberNames:names,jobs:list,checks:checks,today:today,cutoff:cutoff};
}

function arcCollabCheck_(job,author,status,reason,raw,checkedAt) {
  return [job.member.name,job.member.id,job.date,job.title,job.doi,author?author.name:'',author?author.orcid:'',
    status,reason,raw,(author&&author.sourceUrls||job.sourceUrls||[]).join('\n')||
      (job.doi?'https://api.crossref.org/works/'+encodeURIComponent(job.doi):''),checkedAt||''];
}
function arcCollabRawAffiliations_(author) {
  return author.affiliations.map(function(a){return a.name||a.rorIds.join(' ');}).join('\n');
}
function arcCollabContext_(ss,cfg) {
  var cache=Object.create(null),sheet=ss.getSheetByName(cfg.cacheSheet);
  if(sheet&&sheet.getLastRow()>1){
    sheet.getRange(2,1,sheet.getLastRow()-1,ARC_COLLAB_CACHE_HEADERS_.length).getValues().forEach(function(row){
      var kind=arcCollabText_(row[0]),key=arcCollabText_(row[1]);
      if(!kind||!key)return;
      var data=null;try{data=row[5]?JSON.parse(row[5]):null;}catch(e){return;}
      var record={kind:kind,key:key,status:arcCollabText_(row[2]),fetchedAt:arcCollabText_(row[3]),
        retryAt:arcCollabText_(row[4]),data:data,error:arcCollabText_(row[6]),attemptAt:arcCollabText_(row[7])};
      cache[JSON.stringify([kind,key])]=record;
    });
  }
  var saved=ss.getSheetByName(cfg.resultSheet),savedRows=saved&&saved.getLastRow()>1?
    saved.getRange(2,1,saved.getLastRow()-1,ARC_COLLAB_RESULT_HEADERS_.length).getValues():[];
  return {ss:ss,cfg:cfg,cache:cache,memo:Object.create(null),enriched:Object.create(null),savedRows:savedRows,savedReviewRows:Object.create(null),
    dirty:false,deadline:Date.now()+cfg.maxRunMilliseconds,
    count:{CROSSREF:0,ROR:0,PUBMED:0},blocked:{},lastRequest:{CROSSREF:0,ROR:0,PUBMED:0}};
}
function arcCollabFetch_(kind,key,url,transform,ctx,format) {
  var service=kind.indexOf('PUBMED')===0?'PUBMED':kind;
  var memoKey=JSON.stringify([kind,key]);
  if(ctx.memo[memoKey])return ctx.memo[memoKey];
  var previous=ctx.cache[memoKey],now=Date.now();
  function previousResult(status,error){
    if(previous&&previous.status==='OK'&&previous.data)return {status:'OK',data:previous.data,fetchedAt:previous.fetchedAt,stale:true,error:error||''};
    return {status:status,data:null,fetchedAt:previous?previous.fetchedAt:'',error:error||''};
  }
  if(previous){
    var days=kind==='PUBMED_SEARCH'&&previous.data&&previous.data.ids&&!previous.data.ids.length?7:ctx.cfg.successfulCacheDays;
    if(previous.status==='OK'&&now-Date.parse(previous.fetchedAt)<days*86400000)
      return ctx.memo[memoKey]={status:'OK',data:previous.data,fetchedAt:previous.fetchedAt,stale:false};
    if(Date.parse(previous.retryAt)>now)return ctx.memo[memoKey]=previousResult(previous.status,previous.error);
  }
  var limit=service==='CROSSREF'?ctx.cfg.maxCrossrefRequests:service==='ROR'?ctx.cfg.maxRorRequests:ctx.cfg.maxPubMedRequests;
  var interval=service==='CROSSREF'?ctx.cfg.crossrefIntervalMilliseconds:service==='ROR'?ctx.cfg.rorIntervalMilliseconds:ctx.cfg.pubmedIntervalMilliseconds;
  var control=ctx.cache[JSON.stringify(['CONTROL',service])];
  if(control&&control.data&&Number(control.data.blockedUntil)>now)
    return ctx.memo[memoKey]=previousResult('PENDING_'+service,'Service backoff is active. Try again later.');
  var last=Math.max(ctx.lastRequest[service],control&&control.data?Number(control.data.last)||0:0);
  var wait=Math.max(0,last+interval-now);
  if(ctx.blocked[service]||ctx.count[service]>=limit||now+wait+12000>ctx.deadline)
    return ctx.memo[memoKey]=previousResult('PENDING_'+service,'Batch/time limit reached. Run again to continue.');
  if(wait)Utilities.sleep(wait);
  var stamp=new Date().toISOString(),attempt=Date.now();
  ctx.lastRequest[service]=attempt;ctx.count[service]++;
  ctx.cache[JSON.stringify(['CONTROL',service])]={kind:'CONTROL',key:service,status:'OK',fetchedAt:stamp,retryAt:'',
    data:{last:attempt},error:'',attemptAt:stamp};ctx.dirty=true;
  var data=null,error='',status='OK',retryAt='';
  try{
    var response=UrlFetchApp.fetch(url,{muteHttpExceptions:true,followRedirects:true,
      headers:{Accept:format==='xml'?'application/xml':'application/json','User-Agent':'ARC-BRES-Coauthor-Analysis/2026-11-30'}});
    var code=response.getResponseCode();
    if(code!==200){
      status=code===404?'NOT_FOUND':code===429?'RATE_LIMITED':'HTTP_'+code;
      if(code===429||code===403)ctx.blocked[service]=true;
      throw Error(kind+' '+status);
    }
    data=transform(format==='xml'?response.getContentText():JSON.parse(response.getContentText()));
    if(JSON.stringify(data).length>44000){status='METADATA_TOO_LARGE';throw Error('Metadata exceeds one cache cell; no author list was truncated.');}
  }catch(e){
    if(status==='OK')status=/^ARC_COLLAB_[A-Z_]+$/.test(String(e.message))?String(e.message).replace(/^ARC_COLLAB_/,''):'INVALID_OR_UNAVAILABLE_METADATA';
    error=kind+' '+status;data=null;
    var delay=status==='NOT_FOUND'?7*86400000:status==='RATE_LIMITED'?15*60000:
      /^HTTP_5/.test(status)?5*60000:ctx.cfg.failedCacheHours*3600000;
    retryAt=new Date(Date.now()+delay).toISOString();
    if(status==='RATE_LIMITED'||status==='HTTP_403')
      ctx.cache[JSON.stringify(['CONTROL',service])].data.blockedUntil=Date.parse(retryAt);
  }
  if(status!=='OK'&&previous&&previous.status==='OK'&&previous.data){
    previous.retryAt=retryAt;previous.error=error;previous.attemptAt=stamp;
    return ctx.memo[memoKey]=previousResult(status,error);
  }
  ctx.cache[memoKey]={kind:kind,key:key,status:status,fetchedAt:stamp,retryAt:retryAt,data:data,error:error,attemptAt:stamp};
  return ctx.memo[memoKey]={status:status,data:data,fetchedAt:stamp,stale:false,error:error};
}
function arcCollabRorId_(value) {
  var match=/^(?:https?:\/\/ror\.org\/)?(0[0-9a-hj-km-np-z]{6}[0-9]{2})\/?$/i.exec(arcCollabText_(value));
  return match?'https://ror.org/'+match[1].toLowerCase():'';
}
function arcCollabOrcid_(value) {
  var match=/^(?:https?:\/\/(?:www\.)?orcid\.org\/)?(\d{4}-\d{4}-\d{4}-\d{3}[\dX])$/i.exec(arcCollabText_(value));
  if(!match)return '';
  var id=match[1].toUpperCase(),digits=id.replace(/-/g,''),total=0;
  for(var i=0;i<15;i++)total=(total+Number(digits.charAt(i)))*2;
  var check=(12-total%11)%11;
  return digits.charAt(15)===(check===10?'X':String(check))?'https://orcid.org/'+id:'';
}
function arcCollabPaper_(doi,ctx) {
  var url='https://api.crossref.org/works/'+encodeURIComponent(doi);
  if(ctx.cfg.contactEmail)url+='?mailto='+encodeURIComponent(ctx.cfg.contactEmail);
  return arcCollabFetch_('CROSSREF',doi,url,function(json){
    var work=json.message;
    if(!work||arcCollabDoi_(work.DOI)!==doi)throw Error('DOI mismatch.');
    if(work.author!==undefined&&!Array.isArray(work.author))throw Error('Malformed author list.');
    return {doi:doi,title:Array.isArray(work.title)?work.title[0]||'':'',
      journal:Array.isArray(work['container-title'])?work['container-title'][0]||'':'',
      authors:(work.author||[]).map(function(a){
        if(!a||typeof a!=='object')throw Error('Malformed author.');
        if(a.affiliation!==undefined&&!Array.isArray(a.affiliation))throw Error('Malformed affiliations.');
        var name=arcCollabText_([a.given,a.family].filter(Boolean).join(' '))||arcCollabText_(a.name);
        if(!name)throw Error('Missing author name.');
        return {name:name,orcid:arcCollabOrcid_(a.ORCID),affiliations:(a.affiliation||[]).map(function(aff){
          if(typeof aff==='string')return {name:aff,rorIds:[]};
          if(!aff||typeof aff!=='object')throw Error('Malformed affiliation.');
          var ids=Array.isArray(aff.id)?aff.id:aff.id?[aff.id]:[];
          ids=ids.map(function(v){return arcCollabRorId_(typeof v==='string'?v:v&&v.id);});
          if(aff.ROR)ids.push(arcCollabRorId_(aff.ROR));
          return {name:arcCollabText_(aff.name),rorIds:arcCollabUnique_(ids)};
        })};
      })};
  },ctx);
}
function arcCollabPubMed_(job,ctx) {
  var base='https://eutils.ncbi.nlm.nih.gov/entrez/eutils/',ids=(job.pmids||[]).slice();
  var extra='&tool=arc_bres_collaboration'+(ctx.cfg.contactEmail?'&email='+encodeURIComponent(ctx.cfg.contactEmail):'');
  if(!ids.length){
    var search=arcCollabFetch_('PUBMED_SEARCH',job.doi,
      base+'esearch.fcgi?db=pubmed&retmode=json&retmax=5&term='+encodeURIComponent(job.doi+'[AID]')+extra,
      function(json){
        var result=json.esearchresult;
        if(!result||!Array.isArray(result.idlist))throw Error('ARC_COLLAB_PUBMED_SEARCH_INVALID');
        if(Number(result.count)>5)throw Error('ARC_COLLAB_PUBMED_MULTIPLE_MATCHES');
        return {ids:arcCollabUnique_(result.idlist.map(arcCollabText_).filter(function(id){return /^[1-9]\d*$/.test(id);} ))};
      },ctx);
    if(!search.data)return search;
    ids=search.data.ids;
    if(!ids.length)return {status:'PUBMED_NOT_FOUND',data:null,fetchedAt:search.fetchedAt,error:'No PubMed record was found by exact DOI search.'};
  }
  if(ids.length>5)return {status:'PUBMED_MULTIPLE_MATCHES',data:null,error:'Too many source PMIDs; verify the paper identity.'};
  return arcCollabFetch_('PUBMED_RECORD',job.doi+'|'+ids.join(','),
    base+'efetch.fcgi?db=pubmed&retmode=xml&id='+encodeURIComponent(ids.join(','))+extra,
    function(xml){return arcCollabParsePubMed_(xml,job.doi);},ctx,'xml');
}
function arcCollabParsePubMed_(xml,doi) {
  if(/<!ENTITY/i.test(xml))throw Error('ARC_COLLAB_PUBMED_XML_INVALID');
  xml=String(xml).replace(/<!DOCTYPE[^>]*>/gi,'');
  var root=XmlService.parse(xml).getRootElement();
  if(root.getName()!=='PubmedArticleSet')throw Error('ARC_COLLAB_PUBMED_XML_INVALID');
  function children(element,name){return element?element.getChildren(name):[];}
  function child(element,name){return element?element.getChild(name):null;}
  function text(element){return element?arcCollabText_(element.getValue()):'';}
  function attribute(element,name){var a=element.getAttribute(name);return a?a.getValue():'';}
  var matches=root.getChildren('PubmedArticle').filter(function(record){
    var citation=child(record,'MedlineCitation'),article=child(citation,'Article'),data=child(record,'PubmedData');
    return children(child(data,'ArticleIdList'),'ArticleId').some(function(id){return attribute(id,'IdType')==='doi'&&arcCollabDoi_(text(id))===doi;})||
      children(article,'ELocationID').some(function(id){return attribute(id,'EIdType')==='doi'&&arcCollabDoi_(text(id))===doi;});
  });
  if(matches.length!==1)throw Error(matches.length?'ARC_COLLAB_PUBMED_MULTIPLE_MATCHES':'ARC_COLLAB_PUBMED_DOI_MISMATCH');
  var record=matches[0],citation=child(record,'MedlineCitation'),article=child(citation,'Article');
  var pmid=text(child(citation,'PMID'));
  if(!/^[1-9]\d*$/.test(pmid))throw Error('ARC_COLLAB_PUBMED_XML_INVALID');
  var corrections=children(child(citation,'CommentsCorrectionsList'),'CommentsCorrections').filter(function(item){
    return /^(ErratumIn|ErratumFor|RetractionIn|RetractionOf|ExpressionOfConcernIn|ExpressionOfConcernFor|UpdateIn)$/.test(attribute(item,'RefType'));
  }).map(function(item){return {type:attribute(item,'RefType'),pmid:text(child(item,'PMID'))};});
  var types=children(child(article,'PublicationTypeList'),'PublicationType').map(text);
  return {doi:doi,pmid:pmid,title:text(child(article,'ArticleTitle')),
    journal:text(child(child(article,'Journal'),'Title')),corrections:corrections,
    publicationTypes:types,
    publicationNotice:types.some(function(t){return /Retracted Publication|Retraction of Publication|Published Erratum|Expression of Concern/i.test(t);}),
    authors:children(child(article,'AuthorList'),'Author').map(function(author){
      var given=text(child(author,'ForeName'))||text(child(author,'Initials')),family=text(child(author,'LastName'));
      var collective=text(child(author,'CollectiveName'));
      var orcids=children(author,'Identifier').filter(function(id){return /^ORCID$/i.test(attribute(id,'Source'));}).map(function(id){return arcCollabOrcid_(text(id));}).filter(Boolean);
      return {name:[given,family].filter(Boolean).join(' ')||collective,given:given,family:family,
        initialName:[text(child(author,'Initials')),family].filter(Boolean).join(' '),orcid:orcids[0]||'',
        reviewStatus:collective?'PUBMED_COLLECTIVE_AUTHOR_REVIEW':attribute(author,'ValidYN')==='N'?'PUBMED_AUTHOR_REVIEW':'',
        affiliations:children(author,'AffiliationInfo').map(function(info){
          return {name:text(child(info,'Affiliation')),rorIds:arcCollabUnique_(children(info,'Identifier').filter(function(id){
            return /^ROR$/i.test(attribute(id,'Source'));
          }).map(function(id){return arcCollabRorId_(text(id));}))};
        })};
    })};
}
function arcCollabCleanAffiliations_(affiliations) {
  var result=[],seen=Object.create(null);
  affiliations.forEach(function(aff){
    var parts=arcCollabText_(aff.name).split(/[;；\n]+/).map(arcCollabText_).filter(function(part){
      return part&&!/^(?:electronic\s+address|e-?mail|correspondence)\s*:/i.test(part)&&!/^\S+@\S+$/.test(part);
    });
    if(!parts.length&&aff.rorIds.length)parts=[''];
    parts.forEach(function(part){
      var item={name:part,rorIds:parts.length===1?aff.rorIds.slice():[]},key=JSON.stringify([part,item.rorIds]);
      if(!seen[key]){seen[key]=true;result.push(item);}
    });
  });
  return result;
}
/** Match within one DOI only; never copy the whole paper's affiliations to each author. */
function arcCollabPubMedNameKey_(name) {
  return arcCollabPersonKey_(name).replace(/[\s\p{Pd}\u00ad]+/gu,'');
}
function arcCollabMergePubMedAuthors_(crossrefAuthors,pubmed,requiresReview) {
  var source='https://pubmed.ncbi.nlm.nih.gov/'+pubmed.pmid+'/',hasBase=crossrefAuthors.length>0;
  var authors=hasBase?crossrefAuthors:pubmed.authors,counts=Object.create(null);
  authors.forEach(function(a){var k=arcCollabPubMedNameKey_(a.name);counts[k]=(counts[k]||0)+1;});
  return authors.map(function(original){
    var author=JSON.parse(JSON.stringify(original)),match=null,reason='';
    author.metadataSources=hasBase?['Crossref']:['PubMed'];author.sourceUrls=[source];
    author.affiliations=arcCollabCleanAffiliations_(author.affiliations||[]);
    if(!hasBase)match=original;
    else {
      var sameOrcid=author.orcid?pubmed.authors.filter(function(a){return a.orcid&&a.orcid===author.orcid;}):[];
      if(sameOrcid.length===1)match=sameOrcid[0];
      else if(sameOrcid.length>1)reason='A repeated ORCID makes the author mapping ambiguous.';
      if(!match&&!reason){
        var nameKey=arcCollabPubMedNameKey_(author.name),exact=pubmed.authors.filter(function(a){return nameKey&&arcCollabPubMedNameKey_(a.name)===nameKey;});
        if(exact.length===1&&counts[nameKey]===1)match=exact[0];
        else if(exact.length>1||counts[nameKey]>1)reason='Repeated author names cannot be matched safely.';
        else {
          var initials=pubmed.authors.filter(function(a){return nameKey&&a.initialName&&arcCollabPubMedNameKey_(a.initialName)===nameKey;});
          if(initials.length===1)match=initials[0];
          else reason='No unique author identity match between Crossref and PubMed.';
        }
      }
      if(match&&author.orcid&&match.orcid&&author.orcid!==match.orcid){match=null;reason='The author ORCIDs conflict across sources.';}
    }
    if(match){
      author.orcid=author.orcid||match.orcid;
      author.affiliations=arcCollabCleanAffiliations_(author.affiliations.concat(match.affiliations||[]));
      if(hasBase)author.metadataSources.push('PubMed');
      if(match.reviewStatus){author.reviewStatus=match.reviewStatus;reason='PubMed marks this as a collective or invalid author record.';}
    }else author.reviewStatus='PUBMED_AUTHOR_MATCH_REVIEW';
    if(hasBase&&crossrefAuthors.length!==pubmed.authors.length){author.reviewStatus='PUBMED_AUTHOR_LIST_REVIEW';reason='The two sources have different author counts; verify the author list.';}
    if(requiresReview){author.reviewStatus='PUBMED_CORRECTION_REVIEW';reason='PubMed reports a notice that requires verification before adding overseas results.';}
    if(reason)author.reviewReason=reason;
    return author;
  });
}
function arcCollabIsCorrectionTitle_(title) {
  return /^(?:(?:author|publisher)\s+)?(?:correction|erratum|corrigendum)(?:\s+to)?\s*[:：]/i.test(arcCollabText_(title));
}
function arcCollabPubMedNotice_(pub,ctx) {
  var types=pub.publicationTypes||[], links=pub.corrections||[];
  if(types.some(function(type){return /retract|expression of concern/i.test(type);})||
      links.some(function(link){return /^(?:Retraction|ExpressionOfConcern)/.test(link.type);})||
      /^(?:retraction|expression of concern)\b/i.test(pub.title||''))return 'REVIEW';
  if(types.indexOf('Published Erratum')>=0||links.some(function(link){return link.type==='ErratumFor';})||
      arcCollabIsCorrectionTitle_(pub.title))return 'SKIP';
  if(pub.publicationNotice||links.some(function(link){return link.type==='UpdateIn';}))return 'REVIEW';
  var errata=links.filter(function(link){return link.type==='ErratumIn';});
  if(!errata.length)return '';
  if(!ctx.pubmedNoticeByPmid){
    ctx.pubmedNoticeByPmid=Object.create(null);
    Object.keys(ctx.cache||{}).forEach(function(key){
      var entry=ctx.cache[key];
      if(entry.kind==='PUBMED_RECORD'&&entry.status==='OK'&&entry.data&&entry.data.pmid)
        ctx.pubmedNoticeByPmid[entry.data.pmid]=entry.data.title||'';
    });
  }
  return errata.some(function(link){
    var title=ctx.pubmedNoticeByPmid[link.pmid]||'';
    return /(?:correction|erratum|corrigendum)\s+(?:of|to|in)\s+(?:the\s+)?(?:author(?:s|ship| affiliations?| names?| list)?|affiliations?)\b/i.test(title);
  })?'REVIEW':'LINKED_ERRATUM';
}

function arcCollabEnrichedPaper_(job,ctx) {
  var memoKey=JSON.stringify([job.doi,job.pmids||[]]);
  if(ctx.enriched[memoKey])return ctx.enriched[memoKey];
  var base=arcCollabPaper_(job.doi,ctx),urls=['https://api.crossref.org/works/'+encodeURIComponent(job.doi)];
  var result={status:base.status,data:base.data?JSON.parse(JSON.stringify(base.data)):null,error:base.error,
    fetchedAt:base.fetchedAt,stale:base.stale,sourceUrls:urls,notices:[]};
  if(!ctx.cfg.enablePubMed)return ctx.enriched[memoKey]=result;
  var extra=arcCollabPubMed_(job,ctx);
  if(extra.data){
    var pub=extra.data;urls.push('https://pubmed.ncbi.nlm.nih.gov/'+pub.pmid+'/');
    var notice=arcCollabPubMedNotice_(pub,ctx);
    if(notice==='SKIP'){
      result.skipCorrection=true;
      result.notices.push({status:'PUBMED_ERRATUM_SKIPPED',reason:'This DOI is a correction notice. Count collaboration under the original paper DOI.'});
      result.fetchedAt=extra.fetchedAt;
      return ctx.enriched[memoKey]=result;
    }
    if(!result.data)result.data={doi:job.doi,title:pub.title,journal:pub.journal,authors:[]};
    result.data.authors=arcCollabMergePubMedAuthors_(result.data.authors,pub,notice==='REVIEW');
    result.data.authors.forEach(function(author){author.sourceUrls=author.metadataSources.indexOf('Crossref')>=0?urls.slice():[urls[1]];});
    result.status='OK';result.stale=!!(base.stale||extra.stale);result.fetchedAt=extra.fetchedAt;
    if(notice==='REVIEW')result.notices.push({status:'PUBMED_CORRECTION_NOTICE',
      reason:'PubMed reports a notice that requires verification before adding overseas results.'});
  }else {
    var notIndexed=extra.status==='PUBMED_NOT_FOUND';
    result.notices.push({status:notIndexed?'PUBMED_NOT_INDEXED':/PENDING/.test(extra.status)?'PENDING_PUBMED':'PUBMED_LOOKUP_REVIEW',
      reason:extra.error||extra.status});
    if(result.data){
      result.data.authors.forEach(function(author){
        author.metadataSources=['Crossref'];author.sourceUrls=urls.slice();
        if(!notIndexed){author.reviewStatus=/PENDING/.test(extra.status)?'PENDING_PUBMED':'PUBMED_LOOKUP_REVIEW';author.reviewReason=extra.error||extra.status;}
      });
    }else {result.status=/PENDING/.test(extra.status)?'PENDING_PUBMED':extra.status;result.error=extra.error||extra.status;}
  }
  return ctx.enriched[memoKey]=result;
}
function arcCollabSavedAuthor_(row,job,author) {
  if(row[1]!==job.member.id||arcCollabDoi_(row[12])!==job.doi)return false;
  var savedOrcid=arcCollabOrcid_(row[3]);
  return savedOrcid&&author.orcid?savedOrcid===author.orcid:arcCollabPersonKey_(row[2])===arcCollabPersonKey_(author.name);
}
function arcCollabMarkSavedReviews_(ss,cfg,ctx) {
  var sheet=ss.getSheetByName(cfg.resultSheet),count=0;
  if(!sheet)return 0;
  Object.keys(ctx.savedReviewRows).forEach(function(rowNumber){
    var row=ctx.savedRows[Number(rowNumber)-2];
    if(row[15]==='REVIEW_REQUIRED_PUBMED')return;
    sheet.getRange(Number(rowNumber),16,1,1).setValues([['REVIEW_REQUIRED_PUBMED']]);count++;
  });
  return count;
}
function arcCollabOrganization_(record) {
  if(!record||!arcCollabRorId_(record.id)||!Array.isArray(record.locations)||!Array.isArray(record.names))throw Error('Malformed ROR record.');
  var names=record.names,display=names.filter(function(n){return (n.types||[]).indexOf('ror_display')>=0;})[0]||
    names.filter(function(n){return n.lang==='en';})[0]||names[0];
  var countries=[],seen=Object.create(null);
  record.locations.forEach(function(location){
    var g=location.geonames_details||{},code=arcCollabText_(g.country_code).toUpperCase();
    if(!/^[A-Z]{2}$/.test(code))return;
    if(!seen[code]){seen[code]=true;countries.push({code:code,name:arcCollabText_(g.country_name)||code});}
  });
  return {id:arcCollabRorId_(record.id),name:display?arcCollabText_(display.value):'',countries:countries,
    names:names.map(function(n){return arcCollabText_(n.value);}).filter(Boolean),status:record.status||''};
}
function arcCollabJapanHint_(text) {
  return /\bJapan\b|日本|\b(?:University of Tokyo|Kyoto University|Osaka University|Hokkaido University|Nagoya University|Tohoku University)\b/i.test(text);
}
function arcCollabMultiInstitution_(text) {
  // Conservative: a single ROR match must never silently discard another institution.
  text=arcCollabText_(text).replace(/[;；\s]+$/g,'');
  if(/[;；\n]/.test(text))return true;
  // A named college/school/faculty OF a university is a subunit, not necessarily a second institution.
  text=text.replace(/\b(?:college|school|faculty|department)\s+of\s+[^,;]+(?=,)/gi,'');
  var tokens=text.match(/\b(?:universit(?:y|ies)|universit[aä]t|universit[eé]|institute|institution|college|hospital|academy)\b|大学|研究所|学院|病院/gi)||[];
  return tokens.length>1;
}
function arcCollabRegionName_(code) {
  return typeof Intl!=='undefined'&&typeof Intl.DisplayNames==='function'?
    new Intl.DisplayNames(['en'],{type:'region'}).of(code):code;
}
var ARC_COLLAB_REGION_NAMES_;
function arcCollabCountryCodeFromName_(name) {
  if(!ARC_COLLAB_REGION_NAMES_){
    ARC_COLLAB_REGION_NAMES_=Object.assign(Object.create(null),{
      china:'CN','pr china':'CN','p r china':'CN','people\'s republic of china':'CN',
      india:'IN',japan:'JP',philippines:'PH',usa:'US','u s a':'US',uk:'GB','u k':'GB'
    });
    if(typeof Intl!=='undefined'&&typeof Intl.DisplayNames==='function'){
      var names=new Intl.DisplayNames(['en'],{type:'region',fallback:'none'});
      for(var a=65;a<=90;a++)for(var b=65;b<=90;b++){
        var label=names.of(String.fromCharCode(a,b));
        if(label)ARC_COLLAB_REGION_NAMES_[arcCollabPersonKey_(label)]=String.fromCharCode(a,b);
      }
    }
  }
  return ARC_COLLAB_REGION_NAMES_[arcCollabPersonKey_(name)]||'';
}
function arcCollabParsePaperAddress_(aff) {
  if(aff.rorIds.length)return null;
  var cleaned=aff.name.replace(/\s*\.?\s*Electronic address:\s*[^\s,;]+\.?\s*$/i,'');
  if(/[;；\n]/.test(cleaned))return null;
  var parts=cleaned.split(',').map(arcCollabText_).filter(Boolean);
  var tail=parts[parts.length-1]||'';
  var postalPrefix=tail.match(/^\d{4,8}\s+/);
  var countryPart=tail.replace(/^\d{4,8}\s+/,'').replace(/\.$/,'');
  var code=parts.length>1?arcCollabCountryCodeFromName_(countryPart):'';
  if(code){
    parts.pop();
    if(postalPrefix)parts.push(postalPrefix[0].trim());
  }
  var unit=/^(?:college|school|faculty|department|(?:[\w-]+\s+)*laboratory)\s+(?:of|for)\s+/i;
  var first=0;
  while(first<parts.length&&unit.test(parts[first])&&
        !/\b(?:university|institute|hospital|academy)\b/i.test(parts[first])){
    var lab=/\blaboratory\b/i.test(parts[first]);
    first++;
    if(lab&&/^Fujian Province University$/i.test(parts[first]||''))first++;
  }
  // A department name can contain a comma before its final "and ..." component.
  if(first===1&&/^department\s+of\s+/i.test(parts[0])&&
      /^[\p{L} -]+\s+and\s+[\p{L} -]+$/iu.test(parts[first]||'')&&
      !/\b(?:university|institute|hospital|academy|college|center|centre|laboratory)\b/i.test(parts[first])&&
      /\buniversity\b/i.test(parts[first+1]||''))first++;
  var name=parts[first]||'';
  var org=/\b(?:university|institute|institution|centre|center|college|hospital|academy|laboratory|bureau|company|park|reserve|garden)\b/i;
  if(!org.test(name)||arcCollabMultiInstitution_(name)||
      /\b(?:university|institute|institution|hospital|academy|laboratory|ministry)\b/i.test(parts.slice(first+1).join(' ')))return null;
  if(first>0&&!/\buniversity\b/i.test(name))return null;
  var addressKey=arcCollabPersonKey_(parts.slice(first+1).join(' '));
  if(code&&!addressKey)return null;
  return {name:name,orgKey:arcCollabPersonKey_(name),addressKey:addressKey,code:code,
    raw:aff.originalName||aff.name};
}

function arcCollabAssessPaperAddresses_(affiliations,ctx) {
  var expanded=[];
  affiliations.forEach(function(aff){
    var parts=aff.name.split(/[;；\n]/).map(arcCollabText_).filter(Boolean);
    var separate=parts.map(function(name){return {name:name,rorIds:[]};});
    if(!aff.rorIds.length&&parts.length>1&&separate.every(function(item){
      var parsed=arcCollabParsePaperAddress_(item);
      return parsed&&parsed.code;
    }))expanded=expanded.concat(separate);
    else expanded.push(aff);
  });
  var addresses=expanded.map(arcCollabParsePaperAddress_);
  return expanded.map(function(aff,index){
    var address=addresses[index];
    if((!address||!address.code)&&!aff.rorIds.length){
      // Crossref may omit the commas that PubMed retains in the same address.
      var rawKey=arcCollabPersonKey_(aff.name);
      var formatted=addresses.filter(function(other,j){
        return other&&other.code&&arcCollabPersonKey_(expanded[j].name)===rawKey;
      })[0];
      if(formatted)address=Object.assign({},formatted,{raw:aff.originalName||aff.name});
    }
    if(!address)return arcCollabAffiliation_(aff,ctx);
    var matching=addresses.filter(function(other){
      return other&&other.code&&other.orgKey===address.orgKey&&
        (!address.addressKey||address.addressKey===other.addressKey);
    });
    var codes=arcCollabUnique_(matching.map(function(other){return other.code;}));
    if(codes.length>1)return {status:'REVIEW',reason:'The same institution address lists conflicting countries.'};
    if(!codes.length)return arcCollabAffiliation_(aff,ctx);
    var code=codes[0];
    if(code==='JP')return {status:'JAPAN'};
    return {status:'OVERSEAS',affiliation:{name:address.name,country:arcCollabRegionName_(code),
      code:code,ror:'',raw:arcCollabUnique_([address.raw].concat(matching.map(function(other){return other.raw;}))).join('\n'),
      method:'PAPER_ADDRESS_COUNTRY'}};
  });
}
function arcCollabMergeUniversitySubunits_(affiliations) {
  var groups=Object.create(null);
  var candidates=affiliations.map(function(aff){
    if(aff.rorIds.length)return null;
    var address=aff.name.replace(/\s*\.?\s*Electronic address:\s*[^\s,;]+\.?\s*$/i,'').trim();
    if(/[;；\n]/.test(address))return null;
    var parts=address.split(',').map(arcCollabText_).filter(Boolean);
    var unit=parts[0]||'';
    var lab=/^(?:[\w-]+\s+)*laboratory\s+(?:of|for)\s+/i.test(unit);
    if(!lab&&!/^(?:college|school|faculty|department)\s+of\s+/i.test(unit))return null;
    if(arcCollabMultiInstitution_(unit)||/\b(?:university|institute|institution|hospital|academy)\b/i.test(unit))return null;
    var index=1;
    // This phrase in the published lab name describes its provincial programme.
    if(lab&&/^Fujian Province University$/i.test(parts[index]||''))index++;
    var university=parts[index]||'';
    if(parts.length!==index+3||!/\bUniversity\s*$/i.test(university)||
        arcCollabMultiInstitution_(university))return null;
    var city=parts[index+1],country=parts[index+2].replace(/\.$/,'');
    if(!/^[\p{L} .'-]+\s+\d{4,8}$/u.test(city)||!arcCollabCountryCodeFromName_(country))return null;
    var name=[university,city,country].join(', '),key=arcCollabPersonKey_(name);
    var group=groups[key]||(groups[key]={name:name,units:[],originals:[],emitted:false});
    group.units.push(arcCollabPersonKey_(unit));
    group.originals.push(aff.name);
    return group;
  });
  var merged=[];
  affiliations.forEach(function(aff,index){
    var group=candidates[index];
    if(!group||arcCollabUnique_(group.units).length<2){merged.push(aff);return;}
    if(group.emitted)return;
    group.emitted=true;
    merged.push({name:group.name,originalName:arcCollabUnique_(group.originals).join('\n'),rorIds:[]});
  });
  return merged;
}
function arcCollabAffiliation_(aff,ctx) {
  if(arcCollabJapanHint_(aff.name))return {status:'JAPAN',reason:'Japanese affiliation found in paper metadata.'};
  if(aff.rorIds.length>1)return {status:'REVIEW',reason:'Multiple ROR organizations in one affiliation require separation.'};
  if(!aff.name&&!aff.rorIds.length)return {status:'REVIEW',reason:'Empty affiliation record.'};
  // The chosen match for a compound string may identify only one of its institutions.
  if(arcCollabMultiInstitution_(aff.name))return {status:'REVIEW',reason:'Affiliation text may contain multiple institutions; manual separation is needed.'};
  var id=aff.rorIds[0]||'',key=id?'id:'+id:'aff:'+aff.name;
  var url=id?'https://api.ror.org/v2/organizations/'+id.split('/').pop():
    'https://api.ror.org/v2/organizations?affiliation='+encodeURIComponent(aff.name);
  var response=arcCollabFetch_('ROR',key,url,function(json){
    if(id){if(arcCollabRorId_(json.id)!==id)throw Error('ROR ID mismatch.');return {organization:arcCollabOrganization_(json),method:'ROR_ID'};}
    if(!Array.isArray(json.items))throw Error('Malformed ROR search.');
    var chosen=json.items.filter(function(item){return item.chosen===true;});
    return chosen.length===1?{organization:arcCollabOrganization_(chosen[0].organization),method:'ROR_CHOSEN'}:
      {organization:null,method:'NO_CHOSEN_MATCH'};
  },ctx);
  if(!response.data)return {status:/PENDING/.test(response.status)?'PENDING':'REVIEW',reason:response.status};
  var org=response.data.organization;
  if(!org)return {status:'REVIEW',method:response.data.method,reason:'ROR did not return one chosen organization match.'};
  if(org.countries.some(function(c){return c.code==='JP';}))return {status:'JAPAN',reason:'ROR identifies an affiliation in Japan.'};
  if(org.countries.length!==1)return {status:'REVIEW',reason:'Organization location is missing or spans multiple countries.'};
  if(!org.name)return {status:'REVIEW',reason:'Organization has no usable name.'};
  return {status:'OVERSEAS',stale:response.stale,affiliation:{name:org.name,country:org.countries[0].name,
    code:org.countries[0].code,ror:org.id,raw:aff.originalName||aff.name||org.name,method:response.data.method}};
}
function arcCollabAuthor_(author,ctx) {
  if(author.affiliations.some(function(a){return arcCollabJapanHint_(a.name);}))
    return {status:'EXCLUDED_JAPAN',reason:'At least one Japanese affiliation is reported; the whole author is excluded on this paper.'};
  if(author.reviewStatus)return {status:author.reviewStatus,reason:author.reviewReason||'Author metadata needs review.'};
  if(!author.affiliations.length)return {status:'MISSING_AFFILIATIONS',reason:'No usable author affiliation is provided by the available metadata sources.'};
  var affiliationsToAssess=arcCollabMergeUniversitySubunits_(author.affiliations);
  var results=arcCollabAssessPaperAddresses_(affiliationsToAssess,ctx);
  if(results.some(function(r){return r.status==='JAPAN';}))return {status:'EXCLUDED_JAPAN',reason:'At least one Japanese affiliation is reported; all this author\'s institutions are excluded on this paper.'};
  if(results.some(function(r){return r.status==='PENDING';}))return {status:'PENDING_ROR',reason:'Institution queries remain pending. Rerun to continue.'};
  var unresolved=results.filter(function(r){return r.status!=='OVERSEAS';});
  if(unresolved.length)return {status:'AFFILIATION_REVIEW',reason:arcCollabUnique_(unresolved.map(function(r){return r.reason;})).join(' ')};
  var seen=Object.create(null),affiliations=results.map(function(r){return r.affiliation;}).filter(function(a){
    var key=JSON.stringify([a.ror||arcCollabPersonKey_(a.name),a.code]);if(seen[key])return false;seen[key]=true;return true;
  });
  return {status:'OVERSEAS_REPORTED',affiliations:affiliations,stale:results.some(function(r){return r.stale;})};
}

/** Upgrade only the exact prior layouts. Moving columns preserves cells and formatting. */
function arcCollabPrepareLayouts_(ss,cfg) {
  var movedLegacy=ARC_COLLAB_RESULT_COLUMN_ORDER_.map(function(i){return ARC_COLLAB_LEGACY_RESULT_HEADERS_[i];});
  var specs=[{name:cfg.resultSheet,headers:ARC_COLLAB_RESULT_HEADERS_,legacy:ARC_COLLAB_LEGACY_RESULT_HEADERS_,moved:movedLegacy},
    {name:cfg.checkSheet,headers:ARC_COLLAB_CHECK_HEADERS_,legacy:ARC_COLLAB_LEGACY_CHECK_HEADERS_},
    {name:cfg.cacheSheet,headers:ARC_COLLAB_CACHE_HEADERS_}];
  function same(a,b){return b&&a.length===b.length&&a.every(function(v,i){return arcCollabText_(v)===b[i];});}
  // Validate every destination before changing any of them.
  specs.forEach(function(spec){
    spec.sheet=ss.getSheetByName(spec.name);
    if(!spec.sheet||!spec.sheet.getLastRow())return;
    var current=spec.sheet.getRange(1,1,1,Math.max(spec.headers.length,spec.sheet.getLastColumn())).getValues()[0];
    if(same(current,spec.headers))return;
    if(same(current,spec.legacy))spec.upgrade='legacy';
    else if(same(current,spec.moved))spec.upgrade='moved';
    else arcCollabValidateOutput_(spec.sheet,spec.headers);
  });
  specs.forEach(function(spec){
    if(!spec.upgrade)return;
    if(spec.name===cfg.resultSheet&&spec.upgrade==='legacy')
      spec.sheet.moveColumns(spec.sheet.getRange(1,8,1,7),3);
    spec.sheet.getRange(1,1,1,spec.headers.length).setValues([spec.headers]);
  });
}
function arcCollabValidateOutput_(sheet,headers) {
  if(!sheet||!sheet.getLastRow())return;
  var existing=sheet.getRange(1,1,1,Math.max(headers.length,sheet.getLastColumn())).getValues()[0];
  if(existing.length!==headers.length||existing.some(function(h,i){return arcCollabText_(h)!==headers[i];}))
    throw Error('Existing '+sheet.getName()+' has a different layout. Rename that tab or use another configured output name.');
}
function arcCollabSafeCell_(value) {
  // Treat external strings as literal text, never as spreadsheet formulas.
  var text=arcCollabText_(value);
  if(text.length>44000)throw Error('A result cell is too long; existing output was not cleared.');
  return /^[=+@-]/.test(text)?"'"+text:text;
}
function arcCollabUniqueChecks_(rows) {
  var seen=Object.create(null);
  return rows.filter(function(row){
    var key=JSON.stringify([row[1],row[4]||[row[2],row[3]],row[6]||row[5],row[7],row[9]]);
    if(seen[key])return false;seen[key]=true;return true;
  });
}
function arcCollabResultKeys_(row) {
  var member=arcCollabText_(row[1]),doi=arcCollabDoi_(row[12]);
  var name=arcCollabPersonKey_(row[2]),position=arcCollabText_(row[17]);
  var institution=arcCollabRorId_(row[8])||arcCollabPersonKey_(row[4]);
  if(!member||!doi||!name||!institution)throw Error('A Collaboration row is missing its member, DOI, author or institution key.');
  var base=[member,doi,institution,arcCollabText_(row[6]).toUpperCase()];
  var keys=[JSON.stringify(base.concat(['name',name,position]))],orcid=arcCollabOrcid_(row[3]);
  if(orcid)keys.push(JSON.stringify(base.concat(['orcid',orcid])));
  return keys;
}
/** Write only genuinely new rows. Native row insertion preserves existing cells/notes. */
function arcCollabAppendResults_(ss,cfg,candidates,memberOrder,note) {
  var headers=ARC_COLLAB_RESULT_HEADERS_,sheet=ss.getSheetByName(cfg.resultSheet)||ss.insertSheet(cfg.resultSheet);
  arcCollabValidateOutput_(sheet,headers);
  if(!sheet.getLastRow())sheet.getRange(1,1,1,headers.length).setValues([headers]);
  var last=sheet.getLastRow(),stored=last>1?sheet.getRange(2,1,last-1,headers.length).getValues():[];
  var old=[],seen=Object.create(null),fresh=[],totals=Object.create(null),byMember=Object.create(null);
  stored.forEach(function(row,index){
    if(row.every(function(v){return v===''||v===null;}))return;
    arcCollabResultKeys_(row).forEach(function(key){seen[key]=true;});
    old.push({row:row,offset:index});totals[row[1]]=(totals[row[1]]||0)+1;
  });
  candidates.forEach(function(row){
    var keys=arcCollabResultKeys_(row);
    if(keys.some(function(key){return seen[key];}))return;
    keys.forEach(function(key){seen[key]=true;});
    // Validate all external values before inserting anything into the result body.
    var values=row.map(function(v){return typeof v==='number'?v:arcCollabSafeCell_(v);});
    fresh.push(values);byMember[row[1]]=(byMember[row[1]]||0)+1;totals[row[1]]=(totals[row[1]]||0)+1;
  });
  function compare(a,b){
    var ar=memberOrder[a[1]],br=memberOrder[b[1]];
    ar=ar===undefined?100000:ar;br=br===undefined?100000:br;
    var ad=arcCollabDate_(a[9]),bd=arcCollabDate_(b[9]);
    return ar-br||(ar===100000?String(a[1]).localeCompare(String(b[1])):0)||
      String(bd?bd.first:'').localeCompare(String(ad?ad.first:''))||String(a[12]).localeCompare(String(b[12]))||
      Number(a[17])-Number(b[17])||String(a[4]).localeCompare(String(b[4]));
  }
  fresh.sort(compare);
  var slots=Object.create(null);
  fresh.forEach(function(row){
    var at=old.length;
    for(var i=0;i<old.length;i++)if(compare(row,old[i].row)<0){at=i;break;}
    (slots[at]||(slots[at]=[])).push(row);
  });
  Object.keys(slots).map(Number).sort(function(a,b){return b-a;}).forEach(function(index){
    var group=slots[index],at=index===old.length?last+1:old[index].offset+2;
    if(index<old.length)sheet.insertRowsBefore(at,group.length);
    else if(sheet.getMaxRows()<at+group.length-1)sheet.insertRowsAfter(sheet.getMaxRows(),at+group.length-1-sheet.getMaxRows());
    sheet.getRange(at,1,group.length,headers.length).setValues(group);
  });
  var total=old.length+fresh.length;
  if(fresh.length||!old.length)arcCollabFormat_(sheet,cfg.resultSheet,headers,total,note);
  else sheet.getRange(1,1).setNote(note);
  return {existing:old.length,added:fresh.length,total:total,byMember:byMember,totals:totals};
}
function arcCollabWrite_(ss,name,headers,rows,note) {
  var values=[headers].concat(rows).map(function(row){return row.map(function(v){return typeof v==='number'?v:arcCollabSafeCell_(v);});});
  var sheet=ss.getSheetByName(name)||ss.insertSheet(name),oldRows=sheet.getLastRow();
  arcCollabValidateOutput_(sheet,headers);
  if(sheet.getMaxRows()<values.length)sheet.insertRowsAfter(sheet.getMaxRows(),values.length-sheet.getMaxRows());
  if(sheet.getMaxColumns()<headers.length)sheet.insertColumnsAfter(sheet.getMaxColumns(),headers.length-sheet.getMaxColumns());
  // One batch replaces the table; trailing old data is removed only after success.
  sheet.getRange(1,1,values.length,headers.length).setValues(values);
  if(oldRows>values.length)sheet.getRange(values.length+1,1,oldRows-values.length,headers.length).clearContent();
  arcCollabFormat_(sheet,name,headers,rows.length,note);
  return sheet;
}
function arcCollabFormat_(sheet,name,headers,rowCount,note) {
  sheet.setFrozenRows(1);
  sheet.getRange(1,1,1,headers.length).setFontWeight('bold').setBackground('#174b46').setFontColor('#ffffff').setWrap(true);
  sheet.setRowHeight(1,42);
  if(name!==ARC_COLLAB_CONFIG.cacheSheet){
    sheet.setColumnWidths(1,headers.length,150);
    sheet.getRange(1,1).setNote(note);
    var filter=sheet.getFilter();if(filter)filter.remove();
    sheet.getRange(1,1,rowCount+1,headers.length).createFilter();
    if(rowCount)sheet.getRange(2,1,rowCount,headers.length).setVerticalAlignment('top').setWrap(true);
    if(name===ARC_COLLAB_CONFIG.resultSheet){
      sheet.setColumnWidth(3,190);sheet.setColumnWidth(4,180);sheet.setColumnWidth(5,280);
      sheet.setColumnWidth(8,360);sheet.setColumnWidth(11,330);sheet.setColumnWidth(15,280);
    }else {sheet.setColumnWidth(4,330);sheet.setColumnWidth(9,380);sheet.setColumnWidth(10,380);}
  }
  return sheet;
}
function arcCollabSaveCache_(ctx) {
  if(!ctx.dirty)return;
  var rows=Object.keys(ctx.cache).sort().map(function(key){
    var r=ctx.cache[key];return [r.kind,r.key,r.status,r.fetchedAt,r.retryAt,r.data===null?'':JSON.stringify(r.data),r.error,r.attemptAt];
  });
  var sheet=arcCollabWrite_(ctx.ss,ctx.cfg.cacheSheet,ARC_COLLAB_CACHE_HEADERS_,rows,'Internal public-metadata cache. No credentials.');
  if(!sheet.isSheetHidden())sheet.hideSheet();
}
