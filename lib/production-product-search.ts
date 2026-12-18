export function productionProductMatches(item: { name: string; type: string; unit: string }, query: string) {
  const normalize = (text: string) => text.normalize("NFKC").toLocaleLowerCase().trim().replace(/\s+/g, " ");
  const fields = normalize(`${item.name} ${item.type} ${item.unit}`);
  return normalize(query).split(" ").filter(Boolean).every(word => fields.includes(word));
}
