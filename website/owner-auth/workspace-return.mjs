// Preserve only existing in-app selectors on canonical redirects. A visitor
// cannot choose the account slug or redirect origin through query parameters.
export function workspaceReturn(slug, rawQueryString = '') {
  const query = new URLSearchParams(rawQueryString);
  const next = new URLSearchParams();
  const entry = query.getAll('entry');
  const work = query.getAll('work');
  if (entry.length === 1 && entry[0] === 'website') next.set('entry', 'website');
  if (work.length === 1 && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(work[0])) next.set('work', work[0]);
  return `/app/${slug}/${next.size ? '?' + next : ''}`;
}
