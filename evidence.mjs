// Send only the separate, user-approved search phrase. Never follow source links.
export async function findPapers(query, signal) {
  const url = new URL('https://api.crossref.org/works');
  url.search = new URLSearchParams({ 'query.bibliographic': query, rows: 5, select: 'DOI,title,published,abstract' });
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]) });
  if (!response.ok) throw new Error('Crossref unavailable');
  const items = (await response.json()).message?.items ?? [];
  return items.filter(item => /^10\.\d{4,9}\/\S+$/i.test(item.DOI) && item.title?.[0])
    .slice(0, 5).map((item, i) => ({
      id: `S${i + 1}`, title: item.title[0].slice(0, 350),
      year: item.published?.['date-parts']?.[0]?.[0],
      url: `https://doi.org/${encodeURI(item.DOI).replaceAll('#', '%23').replaceAll('?', '%3F')}`,
      excerpt: item.abstract?.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 1500),
    }));
}
