import { countryOf, findCountry, nationalityOf, placeName, plain } from "./countries";
import { AGE, HEIGHT, optionOf, resolved, type Trait } from "./profile";
import type { Woman } from "./women";

/** What a list of women can be narrowed to. Everything that is set has to be true at once. */
export interface WomenFilter {
  text: string;
  favorites: boolean;
  nationality: string;
  country: string;
  city: string;
  age: readonly [number, number];
  height: readonly [number, number];
  hair: string;
  eyes: string;
  body: string;
  lora: "" | "with" | "without";
}
export const NO_FILTER: WomenFilter = { text: "", favorites: false, nationality: "", country: "", city: "", age: AGE, height: HEIGHT, hair: "", eyes: "", body: "", lora: "" };

type Known = Pick<Woman, "name" | "favorite" | "loras" | "profile" | "page">;
/** Colors as the photographs' own words say them. */
const HAIR_WORDS: Record<string, readonly string[]> = { "red hair": ["red"], "blonde hair": ["blonde"], "dark brown hair": ["dark-brown"], "black hair": ["black"], "brown hair": ["brown"], "gray hair": ["gray"], "dark hair": ["dark-brown", "black"] };

/** What is known about somebody, from what the user entered first, and then from what her own page says. */
export function factsOf({ profile, page, loras }: Known) {
  const found = profile && resolved(profile);
  const seen = loras.find(({ hair }) => hair)?.hair;
  return {
    nationalities: profile?.nationalities ?? [],
    country: profile?.country ?? page?.country ?? null,
    region: profile?.region ?? "",
    city: profile?.city ?? "",
    age: profile?.age ?? page?.age ?? null,
    height: profile?.height ?? null,
    hair: found?.hair ? [found.hair] : seen ? (HAIR_WORDS[seen] ?? []) : [],
    eyes: found?.eyes ?? null,
    body: found?.body ?? null,
  };
}

const whole = (range: readonly [number, number], all: readonly [number, number]) => range[0] <= all[0] && range[1] >= all[1];
/** The end of a slider also stands for everything beyond it. */
const within = (value: number | null, range: readonly [number, number], all: readonly [number, number]) =>
  whole(range, all) || (value !== null && (value >= range[0] || range[0] <= all[0]) && (value <= range[1] || range[1] >= all[1]));

export function filterWomen<W extends Known>(women: readonly W[], filter: WomenFilter): W[] {
  const wanted = plain(filter.text.trim());
  return women.filter((woman) => {
    const facts = factsOf(woman);
    const names = [woman.name, facts.city, facts.region, ...(facts.country ? [placeName(facts.country)] : []), ...facts.nationalities.map(nationalityOf)].map(plain);
    return (
      (!filter.favorites || woman.favorite) &&
      (!wanted || names.some((each, at) => (at === 0 ? each.includes(wanted) : each.startsWith(wanted)))) &&
      (!filter.nationality || facts.nationalities.includes(filter.nationality)) &&
      (!filter.country || facts.country === filter.country) &&
      (!filter.city || plain(facts.city) === plain(filter.city)) &&
      within(facts.age, filter.age, AGE) && within(facts.height, filter.height, HEIGHT) &&
      (!filter.hair || facts.hair.includes(filter.hair)) && (!filter.eyes || facts.eyes === filter.eyes) && (!filter.body || facts.body === filter.body) &&
      (!filter.lora || (filter.lora === "with") === woman.loras.length > 0)
    );
  });
}

/** How many filters are set, besides the name and the favorites, which are always in view. */
export const filtersSet = (filter: WomenFilter) =>
  [filter.nationality, filter.country, filter.city, filter.hair, filter.eyes, filter.body, filter.lora].filter(Boolean).length + (whole(filter.age, AGE) ? 0 : 1) + (whole(filter.height, HEIGHT) ? 0 : 1);

/** Only what somebody has is offered. */
export function filterChoices(women: readonly Known[]) {
  const facts = women.map(factsOf);
  const sorted = (all: (string | null)[], label: (key: string) => string = (key) => key) => [...new Set(all.filter((each): each is string => Boolean(each)))].map((key) => ({ key, label: label(key) })).sort((a, b) => a.label.localeCompare(b.label));
  const trait = (name: Trait) => (key: string) => optionOf(name, key)?.label ?? key;
  return {
    nationality: sorted(facts.flatMap(({ nationalities }) => nationalities), nationalityOf), country: sorted(facts.map(({ country }) => country), placeName), city: sorted(facts.map(({ city }) => city)),
    hair: sorted(facts.flatMap(({ hair }) => hair), trait("hair")), eyes: sorted(facts.map(({ eyes }) => eyes), trait("eyes")), body: sorted(facts.map(({ body }) => body), trait("body")),
  };
}

/** "27, from Belarus" on her page, as numbers and a country. Null for what isn't there. */
export function readPage(about: string | null): Woman["page"] {
  if (!about) return null;
  const age = Number(/^\d{2}/.exec(about)?.[0]) || null;
  const from = /from (.+)$/.exec(about)?.[1];
  return { age, country: from ? (findCountry(from)?.code ?? from) : null };
}
export const isCountry = (code: string) => countryOf(code) !== undefined;
