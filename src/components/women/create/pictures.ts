import { ACCESSORIES, TRAITS, type Trait } from "@/lib/profile";
import { CHOICES, STYLES, type Choice, type StyleId } from "@/lib/women";
import type { TileOption } from "./Tiles";

/** Where the picture of each option is. Those of the LoRA Mixer are used again where they show the same. */
const MIXER: Partial<Record<Choice | "style", Record<string, string>>> = {
  clothing: { "elegant-dress": "outfit-cocktail", casual: "outfit-sweater", jeans: "outfit-jeans", suit: "outfit-suit", "summer-dress": "outfit-summer", sportswear: "outfit-sport", "evening-dress": "outfit-black-evening", "white-summer-dress": "outfit-white-elegant" },
  location: { seville: "place-santa-cruz", "plaza-espana": "place-plaza", berlin: "place-berlin", madrid: "place-madrid", paris: "place-paris", barcelona: "place-barcelona", beach: "place-tropical-beach", hotel: "place-hotel", apartment: "place-penthouse", restaurant: "place-restaurant", pool: "place-pool", garden: "place-garden", streets: "place-shopping", studio: "place-studio" },
  background: { blurred: "place-blurred", plain: "place-plain", dark: "place-dark", "city-lights": "place-city-lights", skyline: "place-skyline", architecture: "place-architecture", sea: "place-sea", greenery: "place-greenery", mountains: "place-distant-mountains" },
  lighting: { daylight: "light-daylight", "golden-hour": "light-golden-hour", sunset: "light-sunset", cinematic: "light-cinematic", studio: "light-soft-studio", night: "photo-night" },
  camera: { "close-up": "photo-close", "full-body": "photo-full", professional: "photo-headshot" },
  style: { hyperrealistic: "photo-photorealistic", professional: "photo-headshot", instagram: "photo-lifestyle", fashion: "photo-fashion", evening: "photo-moody", casual: "photo-street", business: "outfit-navy-suit", cinematic: "photo-cinematic", luxury: "photo-luxury", beach: "place-tropical-beach", travel: "photo-travel", fitness: "outfit-sport", natural: "photo-daylight", "black-white": "photo-mono", "full-body": "photo-full", studio: "photo-studio", "golden-hour": "photo-golden" },
};
const pictureOf = (group: string, key: string) => {
  const known = MIXER[group as Choice]?.[key];
  return known ? `/mixer/${known}.webp` : `/women/${group}-${key}.webp`;
};
const from = (group: string, all: Record<string, { label: string; dot?: string }>): TileOption[] => Object.entries(all).map(([key, { label, dot }]) => ({ key, label, picture: pictureOf(group, key), ...(dot && { dot }) }));

export const traitOptions = (trait: Trait) => from(trait, TRAITS[trait]);
export const accessoryOptions = () => from("accessory", ACCESSORIES);
export const choiceOptions = (choice: Choice) => from(choice, CHOICES[choice]);
export const styleOptions = () => from("style", Object.fromEntries((Object.keys(STYLES) as StyleId[]).filter((id) => id !== "auto").map((id) => [id, STYLES[id]])));
