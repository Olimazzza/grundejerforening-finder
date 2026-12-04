import proj4 from "proj4";

// ETRS89 / UTM zone 32N — the CRS used by Plandata, Bifrost and most Danish public geodata.
proj4.defs("EPSG:25832", "+proj=utm +zone=32 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs");

export type Utm = { x: number; y: number };

export function wgs84ToUtm(lon: number, lat: number): Utm {
  const [x, y] = proj4("EPSG:4326", "EPSG:25832", [lon, lat]);
  return { x, y };
}

export function utmToWgs84({ x, y }: Utm): { lon: number; lat: number } {
  const [lon, lat] = proj4("EPSG:25832", "EPSG:4326", [x, y]);
  return { lon, lat };
}
