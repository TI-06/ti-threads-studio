export const MAX_CHARS = 500;
export const CATEGORIES = ['業務あるある', '改善事例', '便利技', '無料ツール', '開発相談', 'その他'];
export const STATES = ['draft','scheduled','publishing','published','failed','needs_check'];
export function charCount(text) { return Array.from(text || '').length; }
export function validateBody(body) {
  if (typeof body !== 'string' || !body.trim()) throw new Error('投稿文を入力してください。');
  if (charCount(body) > MAX_CHARS) throw new Error(`投稿文は${MAX_CHARS}文字以内です（現在${charCount(body)}文字）。`);
  return body.trim();
}
export function normalizeTopic(topic) {
  const t = String(topic || '').trim().replace(/^#/, '');
  if (charCount(t) > 50 || /[\n\r]/.test(t)) throw new Error('トピックは50文字以内で指定してください。');
  return t;
}
export function validateImage(url) {
  if (!url) return '';
  try {
    const x = new URL(url);
    if (x.protocol !== 'https:' || !x.hostname.includes('.')) throw new Error();
    return x.toString();
  } catch { throw new Error('画像は外部からアクセスできるHTTPSのURLを指定してください。'); }
}
export function validateDestination(url) {
  if (!url) return '';
  try { const x = new URL(url); if (x.protocol !== 'https:' && x.protocol !== 'http:') throw new Error(); return x.toString(); }
  catch { throw new Error('誘導先URLが正しくありません。'); }
}
export function utmUrl(url, id) {
  if (!url) return '';
  const x = new URL(url);
  x.searchParams.set('utm_source','threads');
  x.searchParams.set('utm_medium','social');
  x.searchParams.set('utm_campaign','ti_studio');
  x.searchParams.set('utm_content', id);
  return x.toString();
}
export function composePost(body, destination, id) {
  const clean = validateBody(body);
  const url = validateDestination(destination);
  const result = url ? `${clean}\n\n${utmUrl(url,id)}` : clean;
  validateBody(result);
  return result;
}
export function parseSchedule(input, now = Date.now()) {
  const time = Date.parse(String(input || ''));
  if (!Number.isFinite(time)) throw new Error('予約日時を指定してください。');
  if (time < now + 60_000) throw new Error('予約日時は現在より1分以上先にしてください。');
  if (time > now + 365 * 86_400_000) throw new Error('予約は1年以内で指定してください。');
  return time;
}
export function metricsFromInsights(data) {
  const totals = {views:0,likes:0,replies:0,reposts:0,quotes:0,shares:0};
  for (const entry of (data?.data || [])) {
    if (!Object.hasOwn(totals, entry.name)) continue;
    let value = entry.total_value?.value;
    if (value == null) value = entry.values?.[0]?.value;
    totals[entry.name] = Math.max(0, Number(value) || 0);
  }
  return totals;
}
export function csvEscape(value) { const s = String(value ?? ''); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g,'""')}"` : s; }
export function cleanError(e) { return String(e?.message || e || '不明なエラー').replace(/(access_token|client_secret|code)=([^&\s]+)/gi,'$1=[非表示]').slice(0,280); }
