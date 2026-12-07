// Small input helpers. They never trust the type of what the client sent.
const str = (v) => (typeof v === 'string' ? v.trim() : '');
const num = (v) => {
  if (typeof v === 'number') return v;
  if (typeof v === 'string' && v.trim() !== '') return Number(v);
  return NaN; // null, '', booleans, objects, undefined
};
const isId = (v) => typeof v === 'string' && /^[a-f\d]{24}$/i.test(v);
const validLatLng = (lat, lng) =>
  Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);

module.exports = { str, num, isId, validLatLng };
