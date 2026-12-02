// Add this file to a Google Sheet's Apps Script project.
// Run setupOpenAlexAffiliations once, then fill DOI and/or Title in OpenAlex Input.
// Run updateOpenAlexAffiliations to test. Run installOpenAlexDailyTrigger once
// to enable automatic updates. OPENALEX_API_KEY in Script Properties is optional.

const OA_AFFILIATION_CONFIG = {
  input: 'OpenAlex Input',
  results: 'OpenAlex Affiliations',
  status: 'OpenAlex Status',
  spreadsheetProperty: 'OPENALEX_AFFILIATION_SPREADSHEET_ID',
  cooldownProperty: 'OPENALEX_AFFILIATION_RETRY_AT',
  handler: 'updateOpenAlexAffiliations',
  inputHeaders: ['DOI', 'Title'],
  resultHeaders: [
    'Query key', 'OpenAlex work', 'DOI', 'Paper title', 'Author position',
    'Author name as supplied', 'OpenAlex author name', 'ORCID', 'Institution',
    'Country code', 'Japan status', 'OpenAlex institution', 'ROR', 'Raw affiliation',
  ],
  statusHeaders: ['Query key', 'DOI', 'Title', 'Status', 'Last checked (UTC)', 'Detail'],
  itemsPerRun: 200,
  retryMs: 2 * 24 * 60 * 60 * 1000,
  runBudgetMs: 3 * 60 * 1000,
};

// If the project already has onOpen(), call addOpenAlexMenu() from that function.
function onOpen() {
  addOpenAlexMenu();
}

function addOpenAlexMenu() {
  SpreadsheetApp.getUi().createMenu('OpenAlex')
    .addItem('Initialize OpenAlex sheets', 'setupOpenAlexAffiliations')
    .addItem('Update affiliations now', 'updateOpenAlexAffiliations')
    .addSeparator()
    .addItem('Enable daily updates', 'installOpenAlexDailyTrigger')
    .addToUi();
}

function setupOpenAlexAffiliations() {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  if (!spreadsheet) throw new Error('Open Apps Script from the target spreadsheet and run setup again.');
  openAlexSheets_(spreadsheet, true);
  PropertiesService.getScriptProperties()
    .setProperty(OA_AFFILIATION_CONFIG.spreadsheetProperty, spreadsheet.getId());
}

function installOpenAlexDailyTrigger() {
  const config = OA_AFFILIATION_CONFIG;
  if (!PropertiesService.getScriptProperties().getProperty(config.spreadsheetProperty)) {
    throw new Error('Run setupOpenAlexAffiliations first.');
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    if (!ScriptApp.getProjectTriggers().some(trigger => trigger.getHandlerFunction() === config.handler)) {
      ScriptApp.newTrigger(config.handler).timeBased().everyDays(1).create();
    }
  } finally {
    lock.releaseLock();
  }
}

function updateOpenAlexAffiliations() {
  const config = OA_AFFILIATION_CONFIG;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    const props = PropertiesService.getScriptProperties();
    const id = props.getProperty(config.spreadsheetProperty);
    if (!id) throw new Error('Run setupOpenAlexAffiliations first.');
    const retryAt = Number(props.getProperty(config.cooldownProperty) || 0);
    if (Date.now() < retryAt) {
      console.log('OpenAlex cooldown. Next eligible run: ' + new Date(retryAt).toISOString());
      return;
    }
    const sheets = openAlexSheets_(SpreadsheetApp.openById(id), false);
    const queries = openAlexInputQueries_(openAlexRows_(sheets.input, 2));
    const status = new Map(openAlexRows_(sheets.status, config.statusHeaders.length).map(row => [row[0], row]));
    const results = new Map();
    for (const row of openAlexRows_(sheets.results, config.resultHeaders.length)) {
      if (!results.has(row[0])) results.set(row[0], []);
      results.get(row[0]).push(row);
    }
    const started = Date.now();
    const due = [...queries.values()].filter(query => {
      const old = status.get(query.key);
      return !old || old[3] === 'RATE_LIMITED' || (old[3] !== 'OK' && old[3] !== 'INVALID_DOI'
        && (query.title !== old[2] || started - Date.parse(old[4]) >= config.retryMs));
    }).sort((a, b) => Number(status.has(a.key)) - Number(status.has(b.key))
      || String(status.get(a.key)?.[4] || '').localeCompare(String(status.get(b.key)?.[4] || '')))
      .slice(0, config.itemsPerRun);
    const key = (props.getProperty('OPENALEX_API_KEY') || '').trim();
    let changed = [...status.keys(), ...results.keys()].some(queryKey => !queries.has(queryKey));
    let interruption;
    let activeQueries = [];

    function save(query, match) {
      const detail = match.detail || '';
      let state = match.status;
      if (match.work) {
        const rows = openAlexAffiliationRows_(query.key, match.work);
        results.set(query.key, rows);
        const allAuthorsReturned = !(match.work.authors_count > match.work.authorships.length);
        state = allAuthorsReturned && rows.length && rows.every(row => row[10] !== 'UNKNOWN')
          ? 'OK' : 'AFFILIATION_INCOMPLETE';
      }
      status.set(query.key, [query.key, query.doi, query.title, state, new Date().toISOString(), detail]);
      changed = true;
    }

    try {
      for (const query of due.filter(query => query.invalid)) {
        save(query, {status: 'INVALID_DOI', detail: 'Enter a DOI such as 10.xxxx/example or a doi.org link.'});
      }
      for (const batch of openAlexDoiBatches_(due.filter(query => query.doi && !query.invalid))) {
        if (Date.now() - started >= config.runBudgetMs) break;
        activeQueries = batch;
        for (const [query, match] of openAlexDoiMatches_(batch, key)) save(query, match);
      }
      for (const query of due.filter(query => !query.doi)) {
        if (Date.now() - started >= config.runBudgetMs) break;
        activeQueries = [query];
        save(query, openAlexTitleMatch_(query, key));
      }
    } catch (error) {
      if (!error.openAlexRetryAt) {
        interruption = error;
      } else {
        props.setProperty(config.cooldownProperty, String(error.openAlexRetryAt));
        const detail = 'OpenAlex HTTP 429. Retry after ' + new Date(error.openAlexRetryAt).toISOString();
        for (const query of activeQueries) save(query, {status: 'RATE_LIMITED', detail});
        console.log(detail);
      }
    }

    if (changed) {
      const inputKeys = [...queries.keys()];
      openAlexWriteRows_(sheets.results, config.resultHeaders.length, inputKeys.flatMap(queryKey => results.get(queryKey) || []));
      openAlexWriteRows_(sheets.status, config.statusHeaders.length, inputKeys.map(queryKey => status.get(queryKey)).filter(Boolean));
    }
    if (interruption) throw interruption;
  } finally {
    lock.releaseLock();
  }
}

function openAlexSheets_(spreadsheet, create) {
  const config = OA_AFFILIATION_CONFIG;
  function sheetWithHeaders(name, headers) {
    let sheet = spreadsheet.getSheetByName(name);
    if (!sheet && create) sheet = spreadsheet.insertSheet(name);
    if (!sheet) throw new Error('Missing sheet: ' + name + '. Run setupOpenAlexAffiliations.');
    const range = sheet.getRange(1, 1, 1, headers.length);
    if (sheet.getLastRow() === 0 && create) {
      range.setValues([headers]);
      sheet.setFrozenRows(1);
    } else if (range.getValues()[0].some((value, i) => value !== headers[i])) {
      throw new Error('Unexpected headers in ' + name + '. Expected: ' + headers.join(', '));
    }
    return sheet;
  }
  return {
    input: sheetWithHeaders(config.input, config.inputHeaders),
    results: sheetWithHeaders(config.results, config.resultHeaders),
    status: sheetWithHeaders(config.status, config.statusHeaders),
  };
}

function openAlexRows_(sheet, columns) {
  const count = sheet.getLastRow() - 1;
  return count > 0 ? sheet.getRange(2, 1, count, columns).getValues() : [];
}

function openAlexWriteRows_(sheet, columns, rows) {
  const oldLastRow = sheet.getLastRow();
  const newLastRow = rows.length + 1;
  if (sheet.getMaxRows() < newLastRow) sheet.insertRowsAfter(sheet.getMaxRows(), newLastRow - sheet.getMaxRows());
  // Treat formula-looking external text as literal data in Sheets.
  if (rows.length) sheet.getRange(2, 1, rows.length, columns).setValues(rows.map(row =>
    row.map(value => typeof value === 'string' && /^\s*=/.test(value) ? "'" + value : value)));
  if (oldLastRow > newLastRow) sheet.getRange(newLastRow + 1, 1, oldLastRow - newLastRow, columns).clearContent();
}

function openAlexDoi_(value) {
  const text = String(value || '').trim().replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i, '');
  try {
    return decodeURIComponent(text).toLowerCase();
  } catch (error) {
    return text.toLowerCase();
  }
}

function openAlexNormalizedTitle_(value) {
  return String(value || '').normalize('NFKC').toLowerCase()
    .replace(/<\/?(?:i|b|sub|sup|em|strong)\b[^>]*>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim();
}

function openAlexInputQueries_(rows) {
  const queries = new Map();
  for (const [value, titleValue] of rows) {
    const doi = openAlexDoi_(value);
    const title = String(titleValue || '').trim();
    if (!doi && !title) continue;
    const key = doi ? 'doi:' + doi : 'title:' + openAlexNormalizedTitle_(title);
    const query = {key, doi, title, invalid: !!doi && !/^10\.\d{4,}\/[^\s]+$/.test(doi)};
    if (!queries.has(key)) queries.set(key, query);
  }
  return queries;
}

function openAlexUrl_(path, params) {
  const query = Object.entries(params).map(([name, value]) => encodeURIComponent(name) + '=' + encodeURIComponent(value)).join('&');
  return 'https://api.openalex.org/' + path + (query ? '?' + query : '');
}

function openAlexRequest_(url, key, allowMissing = false) {
  // Serial calls with a small interval suit keyless limits and shared IPs.
  Utilities.sleep(350);
  const headers = {Accept: 'application/json'};
  if (key) headers.Authorization = 'Bearer ' + key;
  const fetch = () => UrlFetchApp.fetch(url, {muteHttpExceptions: true, headers});
  let response = fetch();
  if (response.getResponseCode() === 429) {
    let delay = openAlexRetryDelay_(response);
    if (delay <= 5000) {
      Utilities.sleep(delay + 250);
      response = fetch();
      if (response.getResponseCode() === 429) delay = Math.max(60000, openAlexRetryDelay_(response));
    }
    if (response.getResponseCode() === 429) {
      const error = new Error('OpenAlex HTTP 429');
      error.openAlexRetryAt = Date.now() + delay;
      throw error;
    }
  }
  const code = response.getResponseCode();
  if (allowMissing && code === 404) return null;
  if (code !== 200) {
    let detail = '';
    try {
      const body = JSON.parse(response.getContentText());
      detail = [body.error, body.message].filter(value => typeof value === 'string').join(' — ');
    } catch (error) { /* A non-JSON error page can be reported by status alone. */ }
    if (key) detail = detail.split(key).join('[redacted]');
    throw new Error('OpenAlex HTTP ' + code + (detail ? ' — ' + detail.slice(0, 600) : ''));
  }
  return JSON.parse(response.getContentText());
}

function openAlexRetryDelay_(response) {
  let reason;
  try { reason = JSON.parse(response.getContentText()).reason; } catch (error) { /* Header can still be used. */ }
  if (reason === 'daily_budget') {
    const nextDay = new Date();
    nextDay.setUTCHours(24, 1, 0, 0);
    return nextDay.getTime() - Date.now();
  }
  const headers = response.getAllHeaders();
  const header = Object.keys(headers).find(name => name.toLowerCase() === 'retry-after');
  if (header) {
    const value = String(headers[header]).trim();
    const milliseconds = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
    if (Number.isFinite(milliseconds)) return Math.max(1000, milliseconds);
  }
  return 15 * 60 * 1000;
}

function openAlexDoiListUrl_(queries) {
  return openAlexUrl_('works', {
    filter: 'doi:' + queries.map(query => query.doi).join('|'),
    per_page: Math.max(queries.length, 20),
  });
}

function openAlexDoiBatches_(queries) {
  const batches = [];
  let batch = [];
  for (const query of queries) {
    // The list filter reserves a pipe for OR. Use a single-work URL for such DOIs.
    if (/[|,]/.test(query.doi) || openAlexDoiListUrl_([query]).length > 1900) {
      batches.push([query]);
      continue;
    }
    if (batch.length && (batch.length >= 30 || openAlexDoiListUrl_([...batch, query]).length > 1900)) {
      batches.push(batch);
      batch = [];
    }
    batch.push(query);
  }
  if (batch.length) batches.push(batch);
  return batches;
}

function openAlexDoiMatches_(batch, key) {
  if (batch.length === 1) {
    const doi = batch[0].doi.split('/').map(encodeURIComponent).join('/');
    const url = openAlexUrl_('works/https://doi.org/' + doi, {});
    if (url.length > 2000) return [[batch[0], {status: 'QUERY_TOO_LONG'}]];
    const work = openAlexRequest_(url, key, true);
    return [[batch[0], work ? {work} : {status: 'NOT_FOUND'}]];
  }
  const response = openAlexRequest_(openAlexDoiListUrl_(batch), key);
  if (!Array.isArray(response.results)) throw new Error('Invalid OpenAlex Works list response.');
  const byDoi = new Map();
  for (const work of response.results) {
    for (const doi of new Set([work.doi, ...(work.locations || []).map(location => location.doi)].map(openAlexDoi_))) {
      if (!doi) continue;
      if (!byDoi.has(doi)) byDoi.set(doi, []);
      byDoi.get(doi).push(work);
    }
  }
  return batch.map(query => [query, openAlexWorkMatch_(byDoi.get(query.doi) || [], key)]);
}

function openAlexTitleMatch_(query, key) {
  const normalized = openAlexNormalizedTitle_(query.title);
  if (!normalized) return {status: 'TITLE_UNCONFIRMED'};
  const url = openAlexUrl_('works', {
    'search.title': query.title,
    per_page: 25,
  });
  if (url.length > 2000) return {status: 'QUERY_TOO_LONG'};
  const response = openAlexRequest_(url, key);
  if (!Array.isArray(response.results)) throw new Error('Invalid OpenAlex Works search response.');
  const exact = response.results.filter(work => openAlexNormalizedTitle_(work.display_name) === normalized);
  if (!exact.length && response.results.length) {
    return {status: 'TITLE_UNCONFIRMED', detail: 'No exact normalized title among returned results. Add the DOI if available.'};
  }
  return openAlexWorkMatch_(exact, key);
}

function openAlexWorkMatch_(works, key) {
  if (!works.length) return {status: 'NOT_FOUND'};
  if (works.length > 1) {
    return {status: 'AMBIGUOUS', detail: works.map(work => work.doi || work.id).join(' | ').slice(0, 1000)};
  }
  const work = works[0];
  if (work.is_authors_truncated || (work.authors_count || 0) > (work.authorships || []).length) {
    const id = String(work.id || '').split('/').pop();
    if (!/^W\d+$/.test(id)) throw new Error('Invalid OpenAlex work ID in search result.');
    return {work: openAlexRequest_(openAlexUrl_('works/' + id, {}), key)};
  }
  return {work};
}

function openAlexAffiliationRows_(queryKey, work) {
  if (!work.id || !Array.isArray(work.authorships)) throw new Error('Invalid OpenAlex work response.');
  const rows = [];
  for (const [index, authorship] of work.authorships.entries()) {
    const author = authorship.author || {};
    const raw = new Set(authorship.raw_affiliation_strings || []);
    const mapped = authorship.affiliations || [];
    for (const item of mapped) if (item.raw_affiliation_string) raw.add(item.raw_affiliation_string);
    const institutions = authorship.institutions || [];
    const recognized = new Set();
    const common = [queryKey, work.id, openAlexDoi_(work.doi), work.display_name || '',
      index + 1, authorship.raw_author_name || author.display_name || '', author.display_name || '',
      authorship.raw_orcid || author.orcid || ''];
    for (const institution of institutions) {
      const code = /^[A-Z]{2}$/.test(institution.country_code || '') ? institution.country_code : '';
      const strings = mapped.filter(item => institution.id && (item.institution_ids || []).includes(institution.id))
        .map(item => item.raw_affiliation_string).filter(Boolean);
      for (const text of strings) recognized.add(text);
      rows.push([...common, institution.display_name || '', code,
        code === 'JP' ? 'JP' : code ? 'NON_JP' : 'UNKNOWN', institution.id || '',
        institution.ror || '', [...new Set(strings)].join(' | ')]);
    }
    const unmatched = [...raw].filter(text => text && !recognized.has(text));
    for (const text of unmatched) rows.push([...common, '', '', 'UNKNOWN', '', '', text]);
    if (!institutions.length && !unmatched.length) rows.push([...common, '', '', 'UNKNOWN', '', '', '']);
  }
  return rows;
}
