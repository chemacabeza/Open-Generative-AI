import { BACKGROUND, LIGHTING } from "./women";

/** Everything the galleries of the LoRA Mixer offer, and the words that each choice stands for. */

const from = <T extends object>(all: Record<string, T>): Record<string, T> => all;

// ---------- What suits what ----------

export type Mood = "everyday" | "summer" | "work" | "evening" | "winter" | "outdoor" | "wedding" | "spanish" | "fashion";

// ---------- Clothing ----------

export interface Outfit {
  label: string;
  group: string;
  /** What comes before and after its color and its fabric: "elegant | black | silk | evening dress". */
  adjective: string;
  noun: string;
  more?: string;
  /** Its own color and fabric. The user can choose others. */
  color: string | null;
  fabric: string | null;
  plural?: true;
  moods: readonly Mood[];
}
type Short = [label: string, adjective: string, color: string | null, fabric: string | null, noun: string, moods: Mood[], more?: string, plural?: true];
const outfits = (group: string, all: Record<string, Short>) => Object.fromEntries(Object.entries(all).map(([id, [label, adjective, color, fabric, noun, moods, more, plural]]) => [id, { label, group, adjective, color, fabric, noun, moods, ...(more && { more }), ...(plural && { plural }) }]));
export const OUTFITS: Record<string, Outfit> = from<Outfit>({
  ...outfits("Everyday", {
    jeans: ["Casual jeans and white shirt", "casual", "white", "cotton", "shirt", ["everyday", "outdoor"], "and blue jeans"],
    summer: ["Summer dress", "light", null, null, "summer dress", ["summer", "everyday"]],
    denim: ["Denim jacket", "casual", "blue", "denim", "jacket", ["everyday"], "over a white top"],
    sweater: ["Sweater and trousers", "cozy", "cream", "knitted", "sweater", ["everyday", "winter"], "and tailored trousers"],
    street: ["Casual streetwear", "casual urban", null, null, "streetwear", ["everyday"], "with a hooded jacket and sneakers", true],
    leather: ["Leather jacket", "fitted", "black", "leather", "jacket", ["everyday", "fashion"], "over a simple top and dark jeans"],
  }),
  ...outfits("Elegant", {
    "black-evening": ["Black evening dress", "elegant long", "black", null, "evening dress", ["evening"]],
    "red-evening": ["Red evening dress", "elegant long", "red", null, "evening dress", ["evening"]],
    "white-elegant": ["White elegant dress", "elegant", "white", null, "dress", ["evening", "summer"]],
    cocktail: ["Cocktail dress", "elegant knee-length", "emerald green", null, "cocktail dress", ["evening"]],
    designer: ["Luxury designer outfit", "luxurious", "cream", null, "designer outfit", ["fashion", "evening"], "with refined tailoring and gold details"],
    silk: ["Silk dress", "flowing", "champagne-colored", "silk", "dress", ["evening", "summer"]],
    wedding: ["Wedding dress", "romantic", "white", "lace", "wedding dress", ["wedding"]],
  }),
  ...outfits("Professional", {
    "black-suit": ["Black business suit", "sophisticated", "black", null, "business suit", ["work"]],
    "grey-suit": ["Grey business suit", "elegant", "light grey", null, "business suit", ["work"]],
    "white-blazer": ["White blazer", "tailored", "white", null, "blazer", ["work", "fashion"], "over a simple top"],
    "navy-suit": ["Navy business suit", "tailored", "navy blue", null, "business suit", ["work"]],
    office: ["Professional office outfit", "professional", "light blue", "cotton", "blouse", ["work"], "and tailored dark trousers"],
    pencil: ["Elegant pencil skirt and blouse", "elegant", "white", "silk", "blouse", ["work"], "tucked into a black high-waisted pencil skirt"],
  }),
  ...outfits("Seasonal", {
    winter: ["Winter coat", "warm", "camel", "wool", "winter coat", ["winter"], "and a scarf"],
    autumn: ["Autumn outfit", "cozy", "rust-colored", "knitted", "sweater", ["everyday", "outdoor"], "with a long coat and a scarf"],
    beachwear: ["Summer beachwear", "airy", "white", "linen", "beach dress", ["summer"], "with a straw hat"],
    spring: ["Spring floral dress", "light", "pastel pink", null, "floral dress", ["summer", "outdoor"]],
    christmas: ["Christmas outfit", "festive", "red", "knitted", "sweater", ["winter"], "with a Christmas pattern"],
    sport: ["Sportswear", "modern", "dark blue", null, "sportswear", ["outdoor"], undefined, true],
  }),
  ...outfits("Special styles", {
    flamenca: ["Traditional Spanish flamenco dress", "traditional long", "red", null, "flamenco dress with white polka dots and ruffled sleeves", ["spanish"], "and a flower in her hair"],
    feria: ["Andalusian festival outfit", "festive", "turquoise", null, "Andalusian feria dress", ["spanish"], "with polka dots, a fringed shawl and large earrings"],
    fifties: ["Vintage 1950s fashion", "vintage 1950s", "red", null, "swing dress", ["fashion", "summer"], "with white polka dots"],
    parisian: ["Parisian fashion", "chic Parisian", "beige", null, "trench coat", ["fashion", "everyday"], "over a striped top"],
    italian: ["Italian luxury fashion", "luxurious Italian", "ivory", "silk", "blouse", ["fashion", "evening"], "and high-waisted tailored trousers"],
    editorial: ["Modern fashion editorial", "sculptural avant-garde", "black", null, "designer dress", ["fashion"]],
  }),
});
/** What earlier versions offered. Mixes that were saved then still use these words. */
export const OLD_OUTFITS: Record<string, { label: string; text: string }> = {
  suit: { label: "Business suit", text: "an elegant tailored business suit" },
  evening: { label: "Elegant evening dress", text: "an elegant long evening dress" },
  formal: { label: "Formal clothing", text: "formal clothing, a blouse and tailored trousers" },
};
/** Name, and how it looks as a swatch. */
export const COLORS: Record<string, string> = { black: "#17171a", white: "#fbfaf6", "light grey": "#b9bdc3", "navy blue": "#1f2c55", blue: "#2f66c4", "light blue": "#a9cdee", turquoise: "#2fb3ae", "emerald green": "#0f7a55", olive: "#7a7a3c", red: "#c1202b", burgundy: "#6b1328", "pastel pink": "#f2c1cd", purple: "#69439c", yellow: "#efc53f", orange: "#e07a2c", beige: "#d9c3a0", brown: "#6d4a30", gold: "#c9a14a", "champagne-colored": "#ead7b3", silver: "#c7ccd1" };
export const FABRICS = ["silk", "satin", "velvet", "cotton", "linen", "wool", "cashmere", "knitted", "denim", "leather", "lace", "chiffon", "sequined"] as const;

const article = (words: string) => (/^[aeiou]/i.test(words) ? "an" : "a");
/** "an elegant long red silk evening dress". What the user wrote stays as it is. */
export function clothesOf(chosen: string, color: string | null = null, fabric: string | null = null): string {
  const outfit = Object.hasOwn(OUTFITS, chosen) ? OUTFITS[chosen] : null;
  if (!outfit) {
    const text = Object.hasOwn(OLD_OUTFITS, chosen) ? OLD_OUTFITS[chosen].text : chosen;
    return [text, color && `in ${color}`, fabric && `made of ${fabric}`].filter(Boolean).join(" ");
  }
  const words = [outfit.adjective, color ?? outfit.color, fabric ?? outfit.fabric, outfit.noun, outfit.more].filter(Boolean).join(" ");
  return outfit.plural ? words : `${article(words)} ${words}`;
}

// ---------- Photography ----------

export interface Photo {
  label: string;
  group: string;
  lead: string;
  text: string;
  /** Its usual lens and light. The user's own choices go first. */
  lens: string;
  light?: string;
  negative?: string;
  moods: readonly Mood[];
}
type Style = [label: string, lead: string, text: string, lens: string, moods: Mood[], light?: string, negative?: string];
const styles = (group: string, all: Record<string, Style>) => Object.fromEntries(Object.entries(all).map(([id, [label, lead, text, lens, moods, light, negative]]) => [id, { label, group, lead, text, lens, moods, ...(light && { light }), ...(negative && { negative }) }]));
export const PHOTOGRAPHY: Record<string, Photo> = from<Photo>({
  ...styles("Natural", {
    photorealistic: ["Ultra photorealistic", "A photorealistic photograph", "true-to-life colors, fine natural detail, professional full-frame photography", "50", ["everyday", "summer", "spanish", "wedding"]],
    dslr: ["Professional DSLR", "A professional DSLR photograph", "professional full-frame DSLR photography, sharp focus, natural colors", "50", ["work", "everyday"]],
    lifestyle: ["Natural lifestyle photography", "A natural lifestyle photograph", "candid relaxed moment, authentic atmosphere, natural colors", "50", ["everyday", "summer", "outdoor"]],
    travel: ["Travel photography", "A travel photograph", "vivid sense of place, rich natural colors, wide view of the surroundings", "35", ["summer", "outdoor", "spanish"]],
    street: ["Street photography", "A candid street photograph", "spontaneous urban moment, authentic city life", "35", ["everyday"]],
    documentary: ["Documentary photography", "A documentary photograph", "honest unposed moment, natural colors, photojournalism", "35", ["everyday", "outdoor"]],
    daylight: ["Natural daylight", "A natural light photograph", "clean natural colors, realistic soft shadows", "50", ["outdoor"], "natural daylight"],
    golden: ["Golden-hour photography", "A golden hour photograph", "warm natural colors, glowing atmosphere", "85", ["summer", "outdoor"], "warm golden hour sunlight"],
  }),
  ...styles("Portrait", {
    studio: ["Studio portrait", "A professional studio portrait", "clean composition, crisp detail", "85", ["work", "fashion"], "professional studio softbox lighting"],
    headshot: ["Professional headshot", "A professional corporate portrait", "confident approachable look, clean composition, crisp detail", "85", ["work"]],
    moody: ["Moody cinematic portrait", "A moody cinematic portrait", "muted cinematic colors, atmospheric, subtle film grain", "85", ["evening"], "low dramatic light with deep shadows"],
    fineart: ["Fine art photography", "A fine art photograph", "painterly composition, refined muted palette, gallery quality", "50", ["fashion"]],
    wedding: ["Wedding photography", "A professional wedding photograph", "romantic atmosphere, delicate soft colors", "85", ["wedding"]],
    close: ["Close-up portrait", "A close-up portrait photograph", "faces fill the frame, detailed eyes", "85", []],
    full: ["Full-body photograph", "A full-body photograph, head to toe,", "whole figures in frame, professional photography", "35", [], undefined, "cropped head, cropped feet"],
  }),
  ...styles("Fashion", {
    luxury: ["Luxury fashion editorial", "A luxury fashion editorial photograph", "refined luxury styling, polished look, exceptional detail", "85", ["evening", "fashion"]],
    fashion: ["High-fashion photography", "A high-fashion photograph", "bold confident composition, fashion magazine styling, crisp detail", "85", ["fashion"]],
    magazine: ["Magazine cover", "A glossy fashion portrait photograph", "striking centered composition, polished retouching, clean space above the head", "85", ["fashion"], undefined, "letters, title, logo, magazine cover, typography"],
  }),
  ...styles("Atmosphere", {
    cinematic: ["Cinematic photography", "A cinematic film still", "cinematic color grading, dramatic composition, subtle film grain", "50", ["evening", "everyday"]],
    night: ["Night photography", "A night photograph", "glowing city lights, rich dark tones", "35", ["evening"], "night light with glowing city lights", "daylight"],
    mono: ["Black and white", "A black and white photograph", "monochrome, rich tonal contrast, timeless editorial photography", "50", ["fashion"], undefined, "color, sepia"],
    vintage: ["Vintage film", "A vintage 1970s photograph", "analog 35mm film, faded warm colors, soft grain", "50", ["everyday"]],
    polaroid: ["Polaroid", "A Polaroid instant photograph", "instant film look, slightly faded colors, soft contrast, nostalgic snapshot", "35", ["everyday"]],
  }),
});

export const LENSES: Record<string, { label: string; text: string }> = {
  "24": { label: "24mm wide angle", text: "24mm wide angle lens" },
  "35": { label: "35mm environmental portrait", text: "35mm lens" },
  "50": { label: "50mm natural perspective", text: "50mm lens" },
  "85": { label: "85mm portrait", text: "85mm portrait lens" },
  "135": { label: "135mm telephoto", text: "135mm telephoto lens, compressed perspective" },
};
export const FOCUS: Record<string, { label: string; text: string; negative?: string }> = {
  shallow: { label: "Shallow depth of field", text: "shallow depth of field" },
  blur: { label: "Soft background blur", text: "softly blurred background" },
  deep: { label: "Everything in focus", text: "deep focus, sharp background", negative: "blurred background" },
};

// ---------- Backgrounds ----------

export interface Place {
  label: string;
  group: string;
  /** "at Plaza de España in Seville". Null is only a backdrop, and the scene keeps its place. */
  place: string | null;
  details: string;
  /** Light and clothes that suit it. */
  light: string;
  mood: Mood;
  /** People, but no landmark: shorter lenses show more of it. */
  wide?: true;
}
type Spot = [label: string, place: string, details: string, light: string, mood: Mood, wide?: true];
const spots = (group: string, all: Record<string, Spot>) => Object.fromEntries(Object.entries(all).map(([id, [label, place, details, light, mood, wide]]) => [id, { label, group, place, details, light, mood, ...(wide && { wide }) }]));
export const PLACES: Record<string, Place> = from<Place>({
  ...spots("Seville and Spain", {
    plaza: ["Plaza de España, Seville", "at Plaza de España in Seville", "traditional Andalusian architecture, colorful ceramic tiles, beautiful canal reflections", "golden", "summer", true],
    triana: ["Triana Bridge", "by the Triana Bridge in Seville", "iron arches of the bridge, colorful houses, the Guadalquivir river", "blue-hour", "summer", true],
    alcazar: ["Real Alcázar gardens", "in the gardens of the Real Alcázar in Seville", "Mudéjar arches, palm trees, tiled fountains, orange trees", "daylight", "summer", true],
    giralda: ["Seville Cathedral and Giralda", "in front of Seville Cathedral with the Giralda tower", "Gothic stone facade, tall bell tower, orange trees", "golden", "summer", true],
    "santa-cruz": ["Santa Cruz neighborhood", "in a narrow street of the Santa Cruz neighborhood in Seville", "whitewashed houses, flower pots, wrought iron lanterns", "bright-summer", "summer"],
    guadalquivir: ["Guadalquivir river", "on the bank of the Guadalquivir river in Seville", "calm water, palm trees, the Torre del Oro", "sunset", "summer", true],
    "maria-luisa": ["Parque de María Luisa", "in the Parque de María Luisa in Seville", "shaded avenues, tiled benches, fountains, lush trees", "daylight", "summer"],
    mairena: ["Mairena del Alcor countryside", "in the countryside near Mairena del Alcor, Andalusia", "olive groves, golden fields, a white farmhouse", "golden", "outdoor", true],
    cordoba: ["Córdoba patios", "in a traditional patio in Córdoba", "white walls full of flower pots, geraniums, cobblestones", "bright-summer", "summer"],
    alhambra: ["Granada Alhambra", "at the Alhambra in Granada", "carved Moorish arches, reflecting pool, slender columns", "golden", "summer", true],
    marbella: ["Marbella beach", "on the beach in Marbella", "blue Mediterranean sea, palm trees, mountains behind the coast", "bright-summer", "summer", true],
    barcelona: ["Barcelona streets", "in an elegant street of Barcelona", "modernist facades, iron balconies, plane trees", "daylight", "everyday"],
    madrid: ["Madrid city center", "on the Gran Vía in Madrid", "grand historic buildings, lively avenue", "golden", "everyday", true],
  }),
  ...spots("Europe", {
    paris: ["Paris Eiffel Tower", "in Paris with the Eiffel Tower behind", "Eiffel Tower, elegant Parisian buildings, trees along the Seine", "sunset", "fashion", true],
    venice: ["Venice canals", "beside a canal in Venice", "gondolas, old palaces, a small stone bridge", "golden", "summer", true],
    rome: ["Rome Colosseum", "in front of the Colosseum in Rome", "ancient stone arches, umbrella pines", "golden", "summer", true],
    florence: ["Florence streets", "in an old street of Florence", "Renaissance facades, the cathedral dome in the distance", "golden", "summer"],
    como: ["Lake Como", "on a terrace above Lake Como", "blue lake, steep green mountains, elegant villas", "daylight", "summer", true],
    santorini: ["Santorini", "on a terrace in Santorini", "white houses, blue domes, the Aegean Sea", "sunset", "summer", true],
    berlin: ["Berlin Brandenburg Gate", "in front of the Brandenburg Gate in Berlin", "neoclassical columns, wide square", "daylight", "everyday", true],
    london: ["London city center", "in central London", "Big Ben, Westminster Bridge, a red bus", "overcast", "everyday", true],
    alps: ["Swiss Alps", "in the Swiss Alps", "snow-capped peaks, green meadows, a wooden chalet", "morning", "outdoor", true],
    prague: ["Prague Old Town", "in the Old Town of Prague", "Gothic towers, pastel facades, cobblestones", "golden", "everyday", true],
  }),
  ...spots("Luxury locations", {
    hotel: ["Luxury hotel", "in the lobby of a luxury hotel", "marble floor, chandeliers, fresh flowers", "warm-indoor", "evening"],
    penthouse: ["Modern penthouse", "in a modern penthouse", "floor-to-ceiling windows, city skyline, designer furniture", "blue-hour", "evening"],
    rooftop: ["Rooftop terrace", "on a rooftop terrace above the city", "city skyline, string lights, plants", "blue-hour", "evening", true],
    restaurant: ["Luxury restaurant", "in a luxury restaurant", "white tablecloths, crystal glasses, elegant interior", "candle", "evening"],
    yacht: ["Private yacht", "on the deck of a private yacht", "polished teak deck, blue sea, coastline", "bright-summer", "summer", true],
    pool: ["Luxury swimming pool", "beside a luxury infinity pool", "turquoise water, sun loungers, palm trees", "bright-summer", "summer", true],
    villa: ["Mediterranean villa", "on the terrace of a Mediterranean villa", "stone arches, bougainvillea, sea view", "golden", "summer", true],
    ballroom: ["Elegant ballroom", "in an elegant ballroom", "gilded mirrors, crystal chandeliers, parquet floor", "warm-indoor", "evening"],
    mansion: ["Modern mansion", "in front of a modern mansion", "clean architecture, large windows, landscaped garden", "golden", "fashion", true],
  }),
  ...spots("Everyday locations", {
    cafe: ["Coffee shop", "in a cozy coffee shop", "wooden counter, coffee cups, plants", "window", "everyday"],
    office: ["Modern office", "in a modern executive office", "large windows, glass walls, city view", "window", "work"],
    living: ["Living room", "in a bright living room", "comfortable sofa, books, plants", "window", "everyday"],
    kitchen: ["Kitchen", "in a modern kitchen", "marble island, fresh fruit, hanging lamps", "window", "everyday"],
    library: ["Library", "in an old library", "tall wooden bookshelves, reading lamps", "warm-indoor", "everyday"],
    shopping: ["Shopping street", "on an elegant shopping street", "shop windows, awnings, lively sidewalk", "daylight", "everyday"],
    station: ["Train station", "in a grand train station", "arched glass roof, platforms, warm haze", "morning", "everyday", true],
    airport: ["Airport", "in a modern airport terminal", "huge windows, airplanes outside", "daylight", "everyday", true],
    studio: ["Professional photography studio", "in a professional photography studio", "seamless light grey backdrop", "soft-studio", "fashion"],
  }),
  ...spots("Nature", {
    "tropical-beach": ["Tropical beach", "on a tropical beach", "white sand, turquoise water, palm trees", "bright-summer", "summer", true],
    mountains: ["Mountain landscape", "in front of a mountain landscape", "alpine peaks, green meadows, clear air", "morning", "outdoor", true],
    forest: ["Forest", "in a green forest", "tall trees, ferns, sunbeams through the leaves", "morning", "outdoor"],
    waterfall: ["Waterfall", "in front of a waterfall", "falling water, mossy rocks, fine mist", "daylight", "outdoor", true],
    garden: ["Flower garden", "in a blooming flower garden", "roses, hydrangeas, winding path", "daylight", "summer"],
    lavender: ["Lavender fields", "in a lavender field", "endless purple rows, distant hills", "golden", "summer", true],
    snow: ["Snowy mountains", "in snowy mountains", "deep snow, white peaks, fir trees", "daylight", "winter", true],
    desert: ["Desert", "in the desert", "sweeping sand dunes, clear sky", "sunset", "fashion", true],
    lake: ["Lake at sunset", "on the shore of a calm lake", "reflections on the water, distant hills", "sunset", "outdoor", true],
    coast: ["Mediterranean coastline", "on the Mediterranean coast", "cliffs, turquoise sea, pine trees", "warm-afternoon", "summer", true],
  }),
  ...Object.fromEntries(Object.entries(BACKGROUND).map(([id, { label, text }]) => [id === "mountains" ? "distant-mountains" : id, { label: id === "mountains" ? "Distant mountains" : label, group: "Simple backdrops", place: null, details: text, light: "daylight", mood: "fashion" as const }])),
});

// ---------- Lighting ----------

export interface Light {
  label: string;
  group: string;
  text: string;
  negative?: string;
}
const lights = (group: string, all: Record<string, [label: string, text: string, negative?: string]>) => Object.fromEntries(Object.entries(all).map(([id, [label, text, negative]]) => [id, { label, group, text, ...(negative && { negative }) }]));
export const LIGHTS: Record<string, Light> = from<Light>({
  ...lights("Daylight", {
    daylight: ["Natural daylight", "natural daylight"],
    morning: ["Soft morning light", "soft morning light"],
    "golden-hour": ["Golden hour", "warm golden hour sunlight, soft shadows"],
    sunset: ["Sunset", "colorful sunset light"],
    sunrise: ["Sunrise", "delicate sunrise light in pink and gold"],
    "blue-hour": ["Blue hour", "blue hour light with warm lamps"],
    "bright-summer": ["Bright summer sunlight", "bright summer sunlight, clear sky"],
    "warm-afternoon": ["Warm afternoon sunlight", "warm afternoon sunlight"],
    overcast: ["Overcast daylight", "soft overcast daylight, even light"],
    window: ["Window lighting", "soft window light from one side"],
  }),
  ...lights("Studio", {
    "soft-studio": ["Soft studio lighting", "soft studio softbox lighting"],
    beauty: ["Professional beauty lighting", "professional beauty dish lighting, glowing skin, soft fill light"],
    rembrandt: ["Rembrandt lighting", "Rembrandt lighting, a small triangle of light on the shadowed cheek"],
    butterfly: ["Butterfly lighting", "glamour beauty light from high in front, sculpted cheekbones, soft shadow under the chin"],
    "high-key": ["High-key photography", "high-key lighting, bright white tones, almost no shadows", "dark background"],
    "low-key": ["Low-key photography", "low-key lighting, dark tones, deep shadows, one soft light", "bright background"],
  }),
  ...lights("Dramatic", {
    cinematic: ["Cinematic lighting", "soft cinematic lighting"],
    side: ["Dramatic side lighting", "hard light from one side, one half of the face in deep shadow, high contrast", "flat front light"],
    back: ["Backlighting", "strong sun directly behind, glowing hair, lens flare, face in soft shade", "front light"],
    rim: ["Rim lighting", "bright rim light along the hair and shoulders, dark background, face in shadow", "flat front light"],
  }),
  ...lights("Evening and night", {
    candle: ["Candlelight", "warm candlelight"],
    "warm-indoor": ["Warm indoor lighting", "warm indoor lamp light"],
    neon: ["Neon city lighting", "colorful neon city light in pink and blue"],
    moon: ["Moonlight", "cool moonlight at night", "daylight"],
  }),
});
/** Choices of earlier versions, which saved mixes still have. */
export const OLD_LIGHTS: Record<string, { label: string; text: string }> = { studio: LIGHTING.studio, night: LIGHTING.night };
const LIGHT_OF: Record<string, string> = { golden: "golden-hour" };
export const lightOf = (place: Place): string => LIGHT_OF[place.light] ?? place.light;

/** Fine controls, from -2 to 2. The engine has no lamps to move, so each becomes words with a weight. */
export const TUNES = {
  brightness: { label: "Brightness", low: ["dark exposure, dim", "bright exposure"], high: ["bright exposure", "dark, underexposed"] },
  contrast: { label: "Contrast", low: ["soft low contrast", "harsh contrast"], high: ["strong contrast", "flat, washed out"] },
  warmth: { label: "Warmth", low: ["cool blue color temperature", "warm orange tones"], high: ["warm golden color temperature", "cold blue tones"] },
  shadows: { label: "Shadow intensity", low: ["very soft, faint shadows", "hard shadows"], high: ["deep pronounced shadows", "flat shadowless light"] },
  backdrop: { label: "Background illumination", low: ["dark, dimly lit background", "bright background"], high: ["brightly lit background", "dark background"] },
} as const;
export type Tune = keyof typeof TUNES;
export const DIRECTIONS: Record<string, { label: string; text: string }> = {
  left: { label: "From the left", text: "light coming from the left" },
  right: { label: "From the right", text: "light coming from the right" },
  front: { label: "From the front", text: "light coming from the front" },
  behind: { label: "From behind", text: "light coming from behind" },
  above: { label: "From above", text: "light coming from above" },
};
export type Tuning = Record<Tune, number>;
export const NO_TUNING: Tuning = { brightness: 0, contrast: 0, warmth: 0, shadows: 0, backdrop: 0 };
/** What the controls add to the prompt and to what is avoided. */
export function tuned(tuning: Tuning, direction: string): { text: string[]; avoid: string[] } {
  const text: string[] = [], avoid: string[] = [];
  for (const tune of Object.keys(TUNES) as Tune[]) {
    const by = tuning[tune];
    if (by === 0) continue;
    const [words, against] = TUNES[tune][by < 0 ? "low" : "high"];
    text.push(Math.abs(by) > 1 ? `(${words}:1.3)` : words);
    avoid.push(against);
  }
  if (Object.hasOwn(DIRECTIONS, direction)) text.push(DIRECTIONS[direction].text);
  return { text, avoid };
}

// ---------- Poses and accessories ----------

/** A choice for each person. */
export interface Extra {
  label: string;
  group: string;
  text: string;
  /** Stays visible in the close pass over her face. */
  face?: true;
  moods: readonly Mood[];
}
const ALL: readonly Mood[] = ["everyday", "summer", "work", "evening", "winter", "outdoor", "wedding", "spanish", "fashion"];
const extras = (group: string, all: Record<string, [label: string, text: string, moods: readonly Mood[], face?: true]>) => Object.fromEntries(Object.entries(all).map(([id, [label, text, moods, face]]) => [id, { label, group, text, moods, ...(face && { face }) }]));
export const POSES: Record<string, Extra> = from<Extra>({
  ...extras("Standing", {
    standing: ["Standing", "standing", ALL],
    "hand-on-hip": ["Hand on hip", "standing confidently with one hand resting on her hip and her elbow pointing out", ["fashion", "summer", "evening"]],
    "arms-crossed": ["Arms crossed", "standing with her arms crossed", ["work"]],
    leaning: ["Leaning on a wall", "leaning casually with one shoulder against a wall", ["everyday", "fashion"]],
    pockets: ["Hands in pockets", "standing relaxed with her hands in her pockets", ["everyday", "winter", "work"]],
    fashion: ["Fashion pose", "posing like a fashion model", ["fashion", "evening"]],
  }),
  ...extras("Sitting", {
    sitting: ["Sitting", "sitting", ALL],
    chair: ["On a chair, legs crossed", "sitting on a chair with her legs crossed", ["work", "fashion", "evening"]],
    steps: ["On stone steps", "sitting on stone steps", ["everyday", "summer", "spanish"]],
  }),
  ...extras("Moving", {
    walking: ["Walking", "walking towards the camera", ["everyday", "summer", "outdoor", "work", "fashion"]],
    turning: ["Turning around", "turning around with her dress in motion", ["summer", "evening", "wedding", "spanish"]],
    hair: ["Arm raised to her hair", "standing with one arm raised and her hand in her hair", ["summer", "everyday"]],
  }),
  ...extras("Looking", {
    "at-camera": ["Looking at camera", "looking at the camera", ALL],
    away: ["Looking away", "turning her head to the side and looking away from the camera", ["everyday", "outdoor", "evening"]],
    shoulder: ["Over the shoulder", "seen from behind and looking back over her shoulder at the camera", ["evening", "fashion", "wedding"]],
  }),
});
export const ACCESSORIES: Record<string, Extra> = from<Extra>({
  ...extras("Jewelry", {
    earrings: ["Gold earrings", "elegant gold earrings", ["evening", "fashion", "spanish", "summer"], true],
    pearls: ["Pearl necklace", "a pearl necklace", ["evening", "wedding", "work"], true],
    statement: ["Statement necklace", "a large statement necklace", ["fashion", "evening"], true],
    watch: ["Wristwatch", "an elegant wristwatch", ["work", "everyday"]],
  }),
  ...extras("Eyewear", {
    sunglasses: ["Sunglasses", "stylish sunglasses", ["summer", "everyday", "fashion"], true],
    glasses: ["Glasses", "elegant thin-framed eyeglasses", ["work"], true],
  }),
  ...extras("Hats and hair", {
    "straw-hat": ["Straw hat", "a wide-brimmed straw hat", ["summer"], true],
    beret: ["Beret", "a wool beret", ["winter", "fashion"], true],
    "hair-flower": ["Flower in her hair", "a flower in her hair", ["spanish", "wedding", "summer"], true],
    headband: ["Headband", "a satin headband", ["everyday"], true],
  }),
  ...extras("Bags and more", {
    handbag: ["Handbag", "a leather handbag", ["everyday", "fashion", "work"]],
    clutch: ["Evening clutch", "a small satin clutch bag", ["evening", "wedding"]],
    scarf: ["Silk scarf", "a patterned silk scarf around her neck", ["everyday", "winter", "fashion"], true],
    fan: ["Spanish fan", "a hand fan in her hand", ["spanish"]],
    umbrella: ["Umbrella", "a transparent umbrella", ["everyday"]],
  }),
});

// ---------- Complete looks ----------

export interface Look {
  title: string;
  outfits: readonly { clothing: string; color?: string; pose?: string; accessory?: string }[];
  photo: string;
  background: string;
  lighting: string;
  lens: string;
  /** What it is made for, when that isn't one. */
  people?: 2;
}
export const LOOKS: Record<string, Look> = {
  business: { title: "Professional business portrait", outfits: [{ clothing: "grey-suit", pose: "arms-crossed" }, { clothing: "navy-suit", pose: "standing" }], photo: "headshot", background: "studio", lighting: "soft-studio", lens: "85" },
  "evening-dress": { title: "Elegant evening dress", outfits: [{ clothing: "black-evening", pose: "standing", accessory: "earrings" }, { clothing: "red-evening", color: "burgundy", accessory: "pearls" }], photo: "luxury", background: "ballroom", lighting: "warm-indoor", lens: "85" },
  street: { title: "Casual street photography", outfits: [{ clothing: "leather", pose: "walking" }, { clothing: "denim", pose: "walking" }], photo: "street", background: "shopping", lighting: "daylight", lens: "35" },
  editorial: { title: "Luxury fashion editorial", outfits: [{ clothing: "designer", pose: "fashion", accessory: "statement" }, { clothing: "editorial", pose: "fashion" }], photo: "fashion", background: "studio", lighting: "butterfly", lens: "85" },
  "beach-sunset": { title: "Beach at sunset", outfits: [{ clothing: "summer", color: "white", pose: "hair" }, { clothing: "summer", color: "light blue" }], photo: "golden", background: "tropical-beach", lighting: "sunset", lens: "50" },
  "plaza-espana": { title: "Seville Plaza de España", outfits: [{ clothing: "summer", color: "yellow", accessory: "earrings" }, { clothing: "white-elegant" }], photo: "photorealistic", background: "plaza", lighting: "bright-summer", lens: "35" },
  "paris-street": { title: "Paris street photography", outfits: [{ clothing: "parisian", pose: "walking", accessory: "beret" }, { clothing: "winter", color: "black", pose: "walking" }], photo: "street", background: "paris", lighting: "overcast", lens: "35" },
  "modern-office": { title: "Modern office", outfits: [{ clothing: "white-blazer", accessory: "glasses" }, { clothing: "pencil" }], photo: "dslr", background: "office", lighting: "window", lens: "50" },
  "luxury-hotel": { title: "Luxury hotel", outfits: [{ clothing: "silk", accessory: "clutch" }, { clothing: "cocktail" }], photo: "luxury", background: "hotel", lighting: "warm-indoor", lens: "50" },
  terrace: { title: "Mediterranean terrace", outfits: [{ clothing: "beachwear" }, { clothing: "summer", color: "turquoise" }], photo: "lifestyle", background: "villa", lighting: "golden-hour", lens: "50" },
  cinematic: { title: "Cinematic photography", outfits: [{ clothing: "leather", pose: "away" }, { clothing: "winter", color: "black" }], photo: "cinematic", background: "rooftop", lighting: "blue-hour", lens: "50" },
  "vintage-film": { title: "Vintage film", outfits: [{ clothing: "fifties", accessory: "headband" }, { clothing: "fifties", color: "navy blue" }], photo: "vintage", background: "cafe", lighting: "window", lens: "50" },
  "studio-portrait": { title: "Professional studio", outfits: [{ clothing: "white-elegant" }, { clothing: "black-evening" }], photo: "studio", background: "studio", lighting: "beauty", lens: "85" },
  "golden-hour": { title: "Golden hour", outfits: [{ clothing: "spring", pose: "shoulder" }, { clothing: "summer", color: "white" }], photo: "golden", background: "lavender", lighting: "golden-hour", lens: "85" },
  "black-white": { title: "Black and white portrait", outfits: [{ clothing: "black-suit" }, { clothing: "white-blazer" }], photo: "mono", background: "studio", lighting: "rembrandt", lens: "85" },
  "two-women": { title: "Two women together", outfits: [{ clothing: "sweater" }, { clothing: "denim" }], photo: "lifestyle", background: "cafe", lighting: "window", lens: "50", people: 2 },
  "full-body": { title: "Full-body fashion photography", outfits: [{ clothing: "italian", pose: "hand-on-hip", accessory: "handbag" }, { clothing: "designer", pose: "standing" }], photo: "full", background: "mansion", lighting: "golden-hour", lens: "35" },
  wedding: { title: "Wedding photography", outfits: [{ clothing: "wedding", accessory: "pearls" }, { clothing: "silk", color: "pastel pink" }], photo: "wedding", background: "garden", lighting: "daylight", lens: "85" },
  "seville-golden-hour": { title: "Seville Golden Hour", outfits: [{ clothing: "red-evening" }, { clothing: "white-elegant" }], photo: "cinematic", background: "plaza", lighting: "golden-hour", lens: "85" },
  "business-women": { title: "Business Women", outfits: [{ clothing: "grey-suit" }, { clothing: "black-suit" }], photo: "headshot", background: "office", lighting: "window", lens: "50" },
  "paris-fashion": { title: "Paris Fashion", outfits: [{ clothing: "black-evening" }], photo: "luxury", background: "paris", lighting: "sunset", lens: "85" },
  "mediterranean-summer": { title: "Mediterranean Summer", outfits: [{ clothing: "summer", color: "white" }], photo: "lifestyle", background: "coast", lighting: "warm-afternoon", lens: "50" },
  "triana-evening": { title: "Triana Evening", outfits: [{ clothing: "white-elegant", color: "blue" }], photo: "cinematic", background: "triana", lighting: "blue-hour", lens: "50" },
  "luxury-restaurant": { title: "Luxury Restaurant", outfits: [{ clothing: "cocktail" }, { clothing: "cocktail", color: "burgundy" }], photo: "luxury", background: "restaurant", lighting: "candle", lens: "50" },
};

/** Clothes for a mood, a different one for each person. */
export const MOOD_OUTFITS: Record<Mood, readonly { clothing: string; color?: string }[]> = {
  everyday: [{ clothing: "sweater" }, { clothing: "denim" }, { clothing: "jeans" }],
  summer: [{ clothing: "summer", color: "light blue" }, { clothing: "white-elegant" }, { clothing: "summer", color: "yellow" }],
  work: [{ clothing: "grey-suit" }, { clothing: "black-suit" }, { clothing: "navy-suit" }],
  evening: [{ clothing: "black-evening" }, { clothing: "red-evening", color: "burgundy" }, { clothing: "silk" }],
  winter: [{ clothing: "winter", color: "red" }, { clothing: "winter" }, { clothing: "sweater" }],
  outdoor: [{ clothing: "jeans" }, { clothing: "autumn" }, { clothing: "sport" }],
  wedding: [{ clothing: "wedding" }, { clothing: "silk", color: "pastel pink" }],
  spanish: [{ clothing: "flamenca" }, { clothing: "feria" }],
  fashion: [{ clothing: "designer" }, { clothing: "editorial" }, { clothing: "parisian" }],
};
const MOOD_PHOTO: Record<Mood, string> = { everyday: "lifestyle", summer: "photorealistic", work: "headshot", evening: "luxury", winter: "photorealistic", outdoor: "travel", wedding: "wedding", spanish: "photorealistic", fashion: "fashion" };
export const photoFor = (mood: Mood) => MOOD_PHOTO[mood];

/** A lens that has room for everybody, and for a landmark behind them. */
export function lensFor(photo: Photo, people: number, wide: boolean): string {
  if (people > 2) return "35";
  if (people === 2) return wide && photo.lens === "35" ? "35" : "50";
  return wide && photo.lens === "85" ? "50" : photo.lens;
}
