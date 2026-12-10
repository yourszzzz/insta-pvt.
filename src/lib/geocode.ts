export type Place = { name: string; latitude: number; longitude: number };

export async function geocodePlace(query: string): Promise<Place | null> {
  const trimmed = query.trim();
  if (!trimmed) return null;
  const params = new URLSearchParams({ q: trimmed, format: "jsonv2", limit: "1" });
  const response = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
    headers: { Accept: "application/json" },
  });
  if (!response.ok) throw new Error("Place lookup is unavailable right now.");
  const results: { display_name: string; lat: string; lon: string }[] = await response.json();
  const first = results[0];
  if (!first) return null;
  return {
    name: first.display_name.split(",").slice(0, 2).join(",").trim(),
    latitude: Number(first.lat),
    longitude: Number(first.lon),
  };
}
