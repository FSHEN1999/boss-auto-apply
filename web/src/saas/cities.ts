import { CHINA_CITY_AREA_DATA, type CityOption } from "../data/cities";

export { CHINA_CITY_AREA_DATA };
export type { CityOption };

export function normalizeCityName(value = ""): string {
  const text = String(value ?? "").trim();
  if (!text) return "";
  const compact = text.toLowerCase().replace(/\s+/g, "");
  const matched = CHINA_CITY_AREA_DATA.find((city) => {
    const names = [
      city.name,
      city.name.replace(/市$/, "").replace(/地区$/, "").replace(/自治州$/, ""),
      ...(city.aliases ?? []),
    ];
    return names.some((item) => compact === String(item).toLowerCase().replace(/\s+/g, ""));
  });
  if (matched) return matched.name;
  if (/[省市区县]$/.test(text)) return text;
  return `${text}市`;
}

function citySearchText(city: CityOption) {
  return [
    city.province,
    city.name,
    city.name.replace(/市$/, "").replace(/地区$/, "").replace(/自治州$/, ""),
    ...(city.aliases ?? []),
  ]
    .filter(Boolean)
    .join(" ");
}

export function cityMatches(city: CityOption, keyword: string) {
  const query = String(keyword ?? "").trim().toLowerCase().replace(/\s+/g, "");
  if (!query) return true;
  return citySearchText(city).toLowerCase().replace(/\s+/g, "").includes(query);
}

export function findCity(name: string): CityOption | null {
  const normalized = normalizeCityName(name);
  return CHINA_CITY_AREA_DATA.find((city) => city.name === normalized) ?? null;
}

export function cityLabel(city: CityOption) {
  return [city.province ? `${city.province} · ${city.name}` : city.name, ...(city.aliases ?? [])].join(" / ");
}

/** Resolves the `city` value the API expects ("深圳市" or "深圳市南山区"). */
export function composeCity(city: string, district: string) {
  const base = normalizeCityName(city) || "深圳市";
  const area = String(district ?? "").trim();
  if (!area || area === "全市") return base;
  return `${base}${area}`;
}
