// A bounded, editable prefill payload. The app still requires confirmation.
export function buildImportLink(feed) {
  if (!/^[a-f0-9]{32}$/.test(feed?.id || '')) return null;
  const base = `limitrss://plaza/import?id=${feed.id}`;
  const address = (value, rsshub = false) => {
    if (typeof value !== 'string' || value.length > 2048 || /[\u0000-\u001f\u007f]/.test(value)) return null;
    try {
      const uri = new URL(value);
      return ['http:', 'https:', ...(rsshub ? ['rsshub:'] : [])].includes(uri.protocol) && uri.hostname && !uri.username && !uri.password ? value : null;
    } catch { return null; }
  };
  const url = address(feed.url, true), title = typeof feed.title === 'string' ? feed.title.trim().slice(0, 200) : '';
  if (!url || !title) return base;
  const query = new URLSearchParams({id: feed.id, url, title});
  const icon = address(feed.icon);
  if (icon) query.set('icon', icon);
  const link = () => 'limitrss://plaza/import?' + query.toString();
  if (link().length > 4096) query.delete('icon');
  return link().length <= 4096 ? link() : base;
}
