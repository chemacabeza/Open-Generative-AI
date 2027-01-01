import { nationalityOf } from "./countries";

/** What people of each nationality usually grow up with, the most usual one first. Only a suggestion: anything else can be typed. */
const TABLE = `
AF Dari,Pashto;AL Albanian;DZ Arabic,Tamazight,French;AD Catalan,Spanish;AO Portuguese,Umbundu,Kimbundu;AG English;AR Spanish;AM Armenian;AU English;AT German;AZ Azerbaijani;BS English;BH Arabic;BD Bengali;BB English;BY Belarusian,Russian
BE Dutch,French,German;BZ English,Belize Creole,Spanish;BJ French,Fon,Yoruba;BT Dzongkha;BO Spanish,Quechua,Aymara;BA Bosnian,Serbian,Croatian;BW Setswana,English;BR Portuguese;BN Malay;BG Bulgarian;BF Mooré,French,Dyula;BI Kirundi,French;KH Khmer
CM French,English,Ewondo;CA English,French;CV Cape Verdean Creole,Portuguese;CF Sango,French;TD Arabic,French;CL Spanish;CN Mandarin Chinese,Cantonese;CO Spanish;KM Comorian,French,Arabic;CG French,Lingala,Kituba;CD Lingala,French,Swahili;CR Spanish
CI French,Dyula,Baoulé;HR Croatian;CU Spanish;CY Greek,Turkish;CZ Czech;DK Danish;DJ Somali,Afar,French,Arabic;DM English,Antillean Creole;DO Spanish;EC Spanish,Quechua;EG Arabic;SV Spanish;GQ Spanish,Fang,French;ER Tigrinya,Arabic;EE Estonian,Russian
SZ Swati,English;ET Amharic,Oromo,Tigrinya;FJ Fijian,English,Fiji Hindi;FI Finnish,Swedish;FR French;GA French,Fang;GM Mandinka,Wolof,English;GE Georgian;DE German;GH Twi,English,Ewe;GR Greek;GL Greenlandic,Danish;GD English;GT Spanish,Kʼicheʼ;GN French,Fula,Susu
GW Guinea-Bissau Creole,Portuguese;GY English,Guyanese Creole;HT Haitian Creole,French;HN Spanish;HK Cantonese,English;HU Hungarian;IS Icelandic;IN Hindi,English,Bengali,Tamil,Telugu,Marathi;ID Indonesian,Javanese,Sundanese;IR Persian,Azerbaijani,Kurdish
IQ Arabic,Kurdish;IE English,Irish;IL Hebrew,Arabic;IT Italian;JM Jamaican Patois,English;JP Japanese;JO Arabic;KZ Kazakh,Russian;KE Swahili,English,Kikuyu;KI Gilbertese,English;XK Albanian,Serbian;KW Arabic;KG Kyrgyz,Russian;LA Lao;LV Latvian,Russian
LB Arabic,French;LS Sesotho,English;LR English,Kpelle;LY Arabic;LI German;LT Lithuanian;LU Luxembourgish,French,German;MO Cantonese,Portuguese;MG Malagasy,French;MW Chichewa,English;MY Malay,Mandarin Chinese,Tamil;MV Dhivehi;ML Bambara,French;MT Maltese,English
MH Marshallese,English;MR Arabic,Pulaar,French;MU Mauritian Creole,French,English;MX Spanish,Nahuatl;FM Chuukese,English;MD Romanian,Russian;MC French,Monégasque;MN Mongolian;ME Montenegrin,Serbian;MA Arabic,Tamazight,French;MZ Portuguese,Makhuwa;MM Burmese
NA Oshiwambo,Afrikaans,English;NR Nauruan,English;NP Nepali,Maithili;NL Dutch,West Frisian;NZ English,Māori;NI Spanish;NE Hausa,Zarma,French;NG English,Hausa,Yoruba,Igbo;KP Korean;MK Macedonian,Albanian;NO Norwegian;OM Arabic;PK Urdu,Punjabi,Pashto,Sindhi
PW Palauan,English;PS Arabic;PA Spanish;PG Tok Pisin,English;PY Spanish,Guaraní;PE Spanish,Quechua;PH Filipino,Cebuano,English;PL Polish;PT Portuguese;PR Spanish,English;QA Arabic;RO Romanian,Hungarian;RU Russian,Tatar;RW Kinyarwanda,French,English;KN English
LC English,Antillean Creole;VC English;WS Samoan,English;SM Italian;ST Portuguese,Forro;SA Arabic;GB-SCT English,Scots,Scottish Gaelic;SN Wolof,French;RS Serbian,Hungarian;SC Seychellois Creole,English,French;SL Krio,English;SG English,Mandarin Chinese,Malay,Tamil
SK Slovak,Hungarian;SI Slovene;SB Solomon Islands Pijin,English;SO Somali,Arabic;ZA Zulu,Xhosa,Afrikaans,English;KR Korean;SS Juba Arabic,Dinka,English;ES Spanish,Catalan,Galician,Basque;LK Sinhala,Tamil;SD Arabic;SR Dutch,Sranan Tongo;SE Swedish
CH German,French,Italian,Romansh;SY Arabic,Kurdish;TW Mandarin Chinese,Taiwanese Hokkien;TJ Tajik;TZ Swahili,English;TH Thai;TL Tetum,Portuguese;TG French,Ewe,Kabiye;TO Tongan,English;TT English;TN Arabic,French;TR Turkish,Kurdish;TM Turkmen;TV Tuvaluan,English
UG Luganda,English,Swahili;UA Ukrainian,Russian;AE Arabic;GB English;US English,Spanish;UY Spanish;UZ Uzbek,Russian;VU Bislama,French,English;VA Italian;VE Spanish;VN Vietnamese;GB-WLS English,Welsh;YE Arabic;ZM Bemba,Nyanja,English;ZW Shona,Ndebele,English`;

const BY_CODE = new Map(TABLE.trim().split(/[;\n]/).map((each) => {
  const at = each.indexOf(" ");
  return [each.slice(0, at), each.slice(at + 1).split(",")] as const;
}));
export const LANGUAGES: readonly string[] = [...new Set([...BY_CODE.values()].flat())].sort((a, b) => a.localeCompare(b));
export const languagesOf = (code: string | null | undefined): readonly string[] => BY_CODE.get(code ?? "") ?? [];

/** Where most people grow up with another one than elsewhere in their country. */
const REGIONS: Record<string, string> = { "BE/Wallonia": "French", "BE/Brussels-Capital": "French", "CA/Quebec": "French", "CN/Guangdong": "Cantonese" };

/** The one to suggest. Empty for a nationality in the user's own words. */
export function languageFor({ nationalities, country, region }: { nationalities: readonly string[]; country: string | null; region: string }): string {
  const code = nationalities[0] ?? country ?? "";
  return (country === code && REGIONS[`${code}/${region}`]) || (languagesOf(code)[0] ?? "");
}
/** For the list: what is usual for her comes first. */
export function languageOptions(nationality: string | null | undefined): { language: string; hint: string }[] {
  const own = languagesOf(nationality);
  return [...own.map((language) => ({ language, hint: nationalityOf(nationality!) })), ...LANGUAGES.filter((each) => !own.includes(each)).map((language) => ({ language, hint: "" }))];
}
