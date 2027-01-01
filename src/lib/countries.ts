/** Countries with what their people are called, and cities to suggest with their regions. Anything else can be typed. */
const TABLE = `
AF|Afghanistan|Afghan|Kabul/Kabul Province;Herat/Herat Province;Mazar-i-Sharif/Balkh Province;Kandahar/Kandahar Province
AL|Albania|Albanian|Tirana/Tirana;Durrës/Durrës;Shkodër/Shkodër;Vlorë/Vlorë
DZ|Algeria|Algerian|Algiers/Algiers;Oran/Oran;Constantine/Constantine;Annaba/Annaba
AD|Andorra|Andorran|Andorra la Vella/Andorra la Vella;Encamp/Encamp;Ordino/Ordino
AO|Angola|Angolan|Luanda/Luanda;Benguela/Benguela;Lubango/Huíla
AG|Antigua and Barbuda|Antiguan|Saint John’s/Saint John;English Harbour/Saint Paul
AR|Argentina|Argentine|Buenos Aires/Buenos Aires;Córdoba/Córdoba;Rosario/Santa Fe;Mendoza/Mendoza;Bariloche/Río Negro;Salta/Salta
AM|Armenia|Armenian|Yerevan/Yerevan;Gyumri/Shirak;Vanadzor/Lori
AU|Australia|Australian|Sydney/New South Wales;Melbourne/Victoria;Brisbane/Queensland;Perth/Western Australia;Adelaide/South Australia;Hobart/Tasmania
AT|Austria|Austrian|Vienna/Vienna;Salzburg/Salzburg;Graz/Styria;Innsbruck/Tyrol;Linz/Upper Austria
AZ|Azerbaijan|Azerbaijani|Baku/Absheron;Ganja/Ganja-Dashkasan;Shaki/Shaki-Zagatala
BS|Bahamas|Bahamian|Nassau/New Providence;Freeport/Grand Bahama
BH|Bahrain|Bahraini|Manama/Capital Governorate;Muharraq/Muharraq
BD|Bangladesh|Bangladeshi|Dhaka/Dhaka;Chittagong/Chittagong;Sylhet/Sylhet;Khulna/Khulna
BB|Barbados|Barbadian|Bridgetown/Saint Michael;Holetown/Saint James;Speightstown/Saint Peter
BY|Belarus|Belarusian|Minsk/Minsk;Brest/Brest Region;Grodno/Grodno Region;Vitebsk/Vitebsk Region
BE|Belgium|Belgian|Brussels/Brussels-Capital;Antwerp/Flanders;Ghent/Flanders;Bruges/Flanders;Liège/Wallonia;Namur/Wallonia
BZ|Belize|Belizean|Belmopan/Cayo;Belize City/Belize District;San Ignacio/Cayo
BJ|Benin|Beninese|Cotonou/Littoral;Porto-Novo/Ouémé;Ouidah/Atlantique
BT|Bhutan|Bhutanese|Thimphu/Thimphu;Paro/Paro;Punakha/Punakha
BO|Bolivia|Bolivian|La Paz/La Paz;Santa Cruz de la Sierra/Santa Cruz;Sucre/Chuquisaca;Cochabamba/Cochabamba
BA|Bosnia and Herzegovina|Bosnian|Sarajevo/Sarajevo Canton;Mostar/Herzegovina-Neretva;Banja Luka/Republika Srpska
BW|Botswana|Botswanan|Gaborone/South-East;Maun/North-West;Francistown/North-East
BR|Brazil|Brazilian|São Paulo/São Paulo;Rio de Janeiro/Rio de Janeiro;Salvador/Bahia;Brasília/Federal District;Belo Horizonte/Minas Gerais;Porto Alegre/Rio Grande do Sul;Recife/Pernambuco;Florianópolis/Santa Catarina
BN|Brunei|Bruneian|Bandar Seri Begawan/Brunei-Muara;Kuala Belait/Belait
BG|Bulgaria|Bulgarian|Sofia/Sofia City;Plovdiv/Plovdiv;Varna/Varna;Veliko Tarnovo/Veliko Tarnovo
BF|Burkina Faso|Burkinabé|Ouagadougou/Centre;Bobo-Dioulasso/Hauts-Bassins
BI|Burundi|Burundian|Gitega/Gitega;Bujumbura/Bujumbura Mairie
KH|Cambodia|Cambodian|Phnom Penh/Phnom Penh;Siem Reap/Siem Reap;Battambang/Battambang
CM|Cameroon|Cameroonian|Yaoundé/Centre;Douala/Littoral;Bamenda/Northwest
CA|Canada|Canadian|Toronto/Ontario;Vancouver/British Columbia;Montreal/Quebec;Ottawa/Ontario;Calgary/Alberta;Quebec City/Quebec;Halifax/Nova Scotia
CV|Cape Verde|Cape Verdean|Praia/Santiago;Mindelo/São Vicente
CF|Central African Republic|Central African|Bangui/Bangui;Bambari/Ouaka
TD|Chad|Chadian|N’Djamena/N’Djamena;Moundou/Logone Occidental
CL|Chile|Chilean|Santiago/Santiago Metropolitan;Valparaíso/Valparaíso;Concepción/Biobío;Antofagasta/Antofagasta;Valdivia/Los Ríos
CN|China|Chinese|Beijing/Beijing;Shanghai/Shanghai;Guangzhou/Guangdong;Shenzhen/Guangdong;Chengdu/Sichuan;Xi’an/Shaanxi;Hangzhou/Zhejiang
CO|Colombia|Colombian|Bogotá/Capital District;Medellín/Antioquia;Cali/Valle del Cauca;Cartagena/Bolívar;Barranquilla/Atlántico
KM|Comoros|Comorian|Moroni/Grande Comore;Mutsamudu/Anjouan
CG|Congo|Congolese|Brazzaville/Brazzaville;Pointe-Noire/Pointe-Noire;Dolisie/Niari
CD|Democratic Republic of the Congo|Congolese|Kinshasa/Kinshasa;Lubumbashi/Haut-Katanga;Goma/North Kivu
CR|Costa Rica|Costa Rican|San José/San José;Heredia/Heredia;Limón/Limón;Liberia/Guanacaste
CI|Côte d’Ivoire|Ivorian|Abidjan/Abidjan;Yamoussoukro/Yamoussoukro;Bouaké/Vallée du Bandama
HR|Croatia|Croatian|Zagreb/Zagreb;Split/Dalmatia;Dubrovnik/Dalmatia;Rijeka/Kvarner;Pula/Istria
CU|Cuba|Cuban|Havana/Havana;Santiago de Cuba/Santiago de Cuba;Trinidad/Sancti Spíritus;Cienfuegos/Cienfuegos
CY|Cyprus|Cypriot|Nicosia/Nicosia District;Limassol/Limassol District;Paphos/Paphos District
CZ|Czechia|Czech|Prague/Prague;Brno/South Moravia;Ostrava/Moravia-Silesia;Olomouc/Olomouc Region
DK|Denmark|Danish|Copenhagen/Capital Region;Aarhus/Jutland;Odense/Funen;Aalborg/Jutland
DJ|Djibouti|Djiboutian|Djibouti/Djibouti;Tadjoura/Tadjourah
DM|Dominica|Dominican|Roseau/Saint George;Portsmouth/Saint John
DO|Dominican Republic|Dominican|Santo Domingo/National District;Santiago de los Caballeros/Santiago;Punta Cana/La Altagracia;Puerto Plata/Puerto Plata
EC|Ecuador|Ecuadorian|Quito/Pichincha;Guayaquil/Guayas;Cuenca/Azuay
EG|Egypt|Egyptian|Cairo/Cairo;Alexandria/Alexandria;Luxor/Luxor;Aswan/Aswan
SV|El Salvador|Salvadoran|San Salvador/San Salvador;Santa Ana/Santa Ana;San Miguel/San Miguel
GQ|Equatorial Guinea|Equatoguinean|Malabo/Bioko Norte;Bata/Litoral
ER|Eritrea|Eritrean|Asmara/Maekel;Massawa/Northern Red Sea;Keren/Anseba
EE|Estonia|Estonian|Tallinn/Harju;Tartu/Tartu;Pärnu/Pärnu
SZ|Eswatini|Swazi|Mbabane/Hhohho;Manzini/Manzini
ET|Ethiopia|Ethiopian|Addis Ababa/Addis Ababa;Gondar/Amhara;Lalibela/Amhara;Mekelle/Tigray
FJ|Fiji|Fijian|Suva/Central Division;Nadi/Western Division;Labasa/Northern Division
FI|Finland|Finnish|Helsinki/Uusimaa;Tampere/Pirkanmaa;Turku/Southwest Finland;Oulu/North Ostrobothnia;Rovaniemi/Lapland
FR|France|French|Paris/Île-de-France;Lyon/Auvergne-Rhône-Alpes;Marseille/Provence;Bordeaux/Nouvelle-Aquitaine;Nice/Provence;Toulouse/Occitania;Strasbourg/Alsace;Nantes/Pays de la Loire;Lille/Hauts-de-France
GA|Gabon|Gabonese|Libreville/Estuaire;Port-Gentil/Ogooué-Maritime
GM|Gambia|Gambian|Banjul/Banjul;Serekunda/Kanifing
GE|Georgia|Georgian|Tbilisi/Tbilisi;Batumi/Adjara;Kutaisi/Imereti
DE|Germany|German|Berlin/Berlin;Hamburg/Hamburg;Munich/Bavaria;Cologne/North Rhine-Westphalia;Frankfurt/Hesse;Stuttgart/Baden-Württemberg;Leipzig/Saxony;Dresden/Saxony;Düsseldorf/North Rhine-Westphalia
GH|Ghana|Ghanaian|Accra/Greater Accra;Kumasi/Ashanti;Cape Coast/Central Region
GR|Greece|Greek|Athens/Attica;Thessaloniki/Macedonia;Heraklion/Crete;Rhodes/South Aegean
GL|Greenland|Greenlandic|Nuuk/Sermersooq;Ilulissat/Avannaata;Sisimiut/Qeqqata
GD|Grenada|Grenadian|St. George’s/Saint George;Gouyave/Saint John
GT|Guatemala|Guatemalan|Guatemala City/Guatemala;Antigua Guatemala/Sacatepéquez;Quetzaltenango/Quetzaltenango
GN|Guinea|Guinean|Conakry/Conakry;Kankan/Kankan;Labé/Labé
GW|Guinea-Bissau|Bissau-Guinean|Bissau/Bissau;Bafatá/Bafatá
GY|Guyana|Guyanese|Georgetown/Demerara-Mahaica;New Amsterdam/East Berbice-Corentyne
HT|Haiti|Haitian|Port-au-Prince/Ouest;Cap-Haïtien/Nord;Jacmel/Sud-Est
HN|Honduras|Honduran|Tegucigalpa/Francisco Morazán;San Pedro Sula/Cortés;La Ceiba/Atlántida
HK|Hong Kong|Hong Konger|Hong Kong/Hong Kong Island;Kowloon/Kowloon;Sha Tin/New Territories
HU|Hungary|Hungarian|Budapest/Budapest;Debrecen/Hajdú-Bihar;Szeged/Csongrád-Csanád;Pécs/Baranya
IS|Iceland|Icelandic|Reykjavík/Capital Region;Akureyri/Northeastern Region;Selfoss/Southern Region
IN|India|Indian|Mumbai/Maharashtra;New Delhi/Delhi;Bengaluru/Karnataka;Kolkata/West Bengal;Chennai/Tamil Nadu;Jaipur/Rajasthan;Hyderabad/Telangana;Kochi/Kerala
ID|Indonesia|Indonesian|Jakarta/Jakarta;Denpasar/Bali;Yogyakarta/Yogyakarta;Bandung/West Java;Surabaya/East Java
IR|Iran|Iranian|Tehran/Tehran;Isfahan/Isfahan;Shiraz/Fars;Tabriz/East Azerbaijan
IQ|Iraq|Iraqi|Baghdad/Baghdad;Erbil/Kurdistan;Basra/Basra;Mosul/Nineveh
IE|Ireland|Irish|Dublin/Leinster;Cork/Munster;Galway/Connacht;Limerick/Munster
IL|Israel|Israeli|Tel Aviv/Tel Aviv District;Jerusalem/Jerusalem District;Haifa/Haifa District
IT|Italy|Italian|Rome/Lazio;Milan/Lombardy;Naples/Campania;Florence/Tuscany;Venice/Veneto;Turin/Piedmont;Bologna/Emilia-Romagna;Palermo/Sicily;Cagliari/Sardinia
JM|Jamaica|Jamaican|Kingston/Surrey;Montego Bay/Cornwall;Mandeville/Middlesex
JP|Japan|Japanese|Tokyo/Tokyo;Osaka/Osaka;Kyoto/Kyoto;Yokohama/Kanagawa;Sapporo/Hokkaido;Fukuoka/Fukuoka;Hiroshima/Hiroshima;Naha/Okinawa
JO|Jordan|Jordanian|Amman/Amman;Aqaba/Aqaba;Irbid/Irbid
KZ|Kazakhstan|Kazakh|Astana/Astana;Almaty/Almaty;Shymkent/Shymkent;Karaganda/Karaganda
KE|Kenya|Kenyan|Nairobi/Nairobi;Mombasa/Mombasa;Kisumu/Kisumu;Nakuru/Nakuru
KI|Kiribati|I-Kiribati|Tarawa/Gilbert Islands
XK|Kosovo|Kosovar|Pristina/Pristina District;Prizren/Prizren District;Peja/Peja District
KW|Kuwait|Kuwaiti|Kuwait City/Al Asimah;Salmiya/Hawalli
KG|Kyrgyzstan|Kyrgyz|Bishkek/Bishkek;Osh/Osh;Karakol/Issyk-Kul
LA|Laos|Laotian|Vientiane/Vientiane Prefecture;Luang Prabang/Luang Prabang;Pakse/Champasak
LV|Latvia|Latvian|Riga/Riga;Liepāja/Courland;Daugavpils/Latgale
LB|Lebanon|Lebanese|Beirut/Beirut;Tripoli/North Lebanon;Byblos/Keserwan-Jbeil;Sidon/South Lebanon
LS|Lesotho|Mosotho|Maseru/Maseru;Leribe/Leribe
LR|Liberia|Liberian|Monrovia/Montserrado;Buchanan/Grand Bassa
LY|Libya|Libyan|Tripoli/Tripolitania;Benghazi/Cyrenaica;Misrata/Tripolitania
LI|Liechtenstein|Liechtensteiner|Vaduz/Oberland;Schaan/Oberland;Eschen/Unterland
LT|Lithuania|Lithuanian|Vilnius/Vilnius County;Kaunas/Kaunas County;Klaipėda/Klaipėda County
LU|Luxembourg|Luxembourgish|Luxembourg/Luxembourg Canton;Esch-sur-Alzette/Esch-sur-Alzette Canton;Echternach/Echternach Canton
MO|Macao|Macanese|Macao/Macau Peninsula;Taipa/Taipa
MG|Madagascar|Malagasy|Antananarivo/Analamanga;Toamasina/Atsinanana;Antsirabe/Vakinankaratra
MW|Malawi|Malawian|Lilongwe/Central Region;Blantyre/Southern Region;Mzuzu/Northern Region
MY|Malaysia|Malaysian|Kuala Lumpur/Kuala Lumpur;George Town/Penang;Kota Kinabalu/Sabah;Kuching/Sarawak
MV|Maldives|Maldivian|Malé/Kaafu Atoll;Addu City/Addu Atoll
ML|Mali|Malian|Bamako/Bamako;Timbuktu/Tombouctou;Ségou/Ségou
MT|Malta|Maltese|Valletta/South Eastern Region;Sliema/Northern Harbour;Victoria/Gozo
MH|Marshall Islands|Marshallese|Majuro/Ratak Chain;Ebeye/Ralik Chain
MR|Mauritania|Mauritanian|Nouakchott/Nouakchott;Nouadhibou/Dakhlet Nouadhibou
MU|Mauritius|Mauritian|Port Louis/Port Louis;Curepipe/Plaines Wilhems
MX|Mexico|Mexican|Mexico City/Mexico City;Guadalajara/Jalisco;Monterrey/Nuevo León;Puebla/Puebla;Oaxaca/Oaxaca;Mérida/Yucatán;Tijuana/Baja California
FM|Micronesia|Micronesian|Palikir/Pohnpei;Weno/Chuuk
MD|Moldova|Moldovan|Chișinău/Chișinău;Bălți/Bălți;Orhei/Orhei
MC|Monaco|Monégasque|Monaco/Monaco-Ville;Monte Carlo/Monte Carlo
MN|Mongolia|Mongolian|Ulaanbaatar/Ulaanbaatar;Erdenet/Orkhon;Darkhan/Darkhan-Uul
ME|Montenegro|Montenegrin|Podgorica/Podgorica;Kotor/Bay of Kotor;Budva/Budva Riviera
MA|Morocco|Moroccan|Casablanca/Casablanca-Settat;Marrakesh/Marrakesh-Safi;Rabat/Rabat-Salé-Kénitra;Fez/Fez-Meknes;Tangier/Tangier-Tetouan-Al Hoceima
MZ|Mozambique|Mozambican|Maputo/Maputo;Beira/Sofala;Nampula/Nampula
MM|Myanmar|Burmese|Yangon/Yangon;Mandalay/Mandalay;Naypyidaw/Naypyidaw
NA|Namibia|Namibian|Windhoek/Khomas;Swakopmund/Erongo
NR|Nauru|Nauruan|Yaren/Yaren
NP|Nepal|Nepali|Kathmandu/Bagmati;Pokhara/Gandaki;Janakpur/Madhesh
NL|Netherlands|Dutch|Amsterdam/North Holland;Rotterdam/South Holland;The Hague/South Holland;Utrecht/Utrecht;Groningen/Groningen;Maastricht/Limburg
NZ|New Zealand|New Zealand|Auckland/Auckland;Wellington/Wellington;Christchurch/Canterbury;Queenstown/Otago
NI|Nicaragua|Nicaraguan|Managua/Managua;Granada/Granada;León/León
NE|Niger|Nigerien|Niamey/Niamey;Agadez/Agadez;Zinder/Zinder
NG|Nigeria|Nigerian|Lagos/Lagos;Abuja/Federal Capital Territory;Ibadan/Oyo;Kano/Kano;Enugu/Enugu
KP|North Korea|North Korean|Pyongyang/Pyongyang;Wonsan/Kangwon
MK|North Macedonia|Macedonian|Skopje/Skopje Region;Ohrid/Southwestern Region;Bitola/Pelagonia
NO|Norway|Norwegian|Oslo/Oslo;Bergen/Vestland;Trondheim/Trøndelag;Stavanger/Rogaland;Tromsø/Troms
OM|Oman|Omani|Muscat/Muscat;Salalah/Dhofar;Nizwa/Ad Dakhiliyah
PK|Pakistan|Pakistani|Karachi/Sindh;Lahore/Punjab;Islamabad/Islamabad Capital Territory;Peshawar/Khyber Pakhtunkhwa
PW|Palau|Palauan|Koror/Koror;Ngerulmud/Melekeok
PS|Palestine|Palestinian|Ramallah/West Bank;Bethlehem/West Bank;Gaza/Gaza Strip
PA|Panama|Panamanian|Panama City/Panamá;David/Chiriquí;Colón/Colón
PG|Papua New Guinea|Papua New Guinean|Port Moresby/National Capital District;Lae/Morobe
PY|Paraguay|Paraguayan|Asunción/Capital District;Encarnación/Itapúa;Ciudad del Este/Alto Paraná
PE|Peru|Peruvian|Lima/Lima;Cusco/Cusco;Arequipa/Arequipa;Trujillo/La Libertad
PH|Philippines|Filipino|Manila/Metro Manila;Cebu City/Cebu;Davao City/Mindanao;Baguio/Cordillera
PL|Poland|Polish|Warsaw/Masovia;Kraków/Lesser Poland;Gdańsk/Pomerania;Wrocław/Lower Silesia;Poznań/Greater Poland;Łódź/Łódź Voivodeship
PT|Portugal|Portuguese|Lisbon/Lisbon;Porto/Norte;Coimbra/Centro;Braga/Minho;Faro/Algarve;Funchal/Madeira
PR|Puerto Rico|Puerto Rican|San Juan/San Juan;Ponce/Ponce;Mayagüez/Mayagüez
QA|Qatar|Qatari|Doha/Doha;Al Wakrah/Al Wakrah
RO|Romania|Romanian|Bucharest/Bucharest;Cluj-Napoca/Transylvania;Timișoara/Banat;Iași/Moldavia;Brașov/Transylvania
RU|Russia|Russian|Moscow/Moscow;Saint Petersburg/Saint Petersburg;Kazan/Tatarstan;Novosibirsk/Siberia;Yekaterinburg/Urals;Sochi/Krasnodar Krai;Vladivostok/Primorsky Krai
RW|Rwanda|Rwandan|Kigali/Kigali;Huye/Southern Province;Musanze/Northern Province
KN|Saint Kitts and Nevis|Kittitian|Basseterre/Saint Kitts;Charlestown/Nevis
LC|Saint Lucia|Saint Lucian|Castries/Castries;Soufrière/Soufrière
VC|Saint Vincent and the Grenadines|Vincentian|Kingstown/Saint Vincent;Port Elizabeth/Bequia
WS|Samoa|Samoan|Apia/Upolu;Salelologa/Savaiʻi
SM|San Marino|Sammarinese|San Marino/San Marino;Serravalle/Serravalle;Borgo Maggiore/Borgo Maggiore
ST|São Tomé and Príncipe|São Toméan|São Tomé/São Tomé Island;Santo António/Príncipe
SA|Saudi Arabia|Saudi|Riyadh/Riyadh;Jeddah/Hejaz;Dammam/Eastern Province
GB-SCT|Scotland|Scottish|Edinburgh/Lothian;Glasgow/Strathclyde;Aberdeen/Grampian;Inverness/Highlands
SN|Senegal|Senegalese|Dakar/Dakar;Saint-Louis/Saint-Louis;Ziguinchor/Casamance
RS|Serbia|Serbian|Belgrade/Belgrade;Novi Sad/Vojvodina;Niš/Southern Serbia
SC|Seychelles|Seychellois|Victoria/Mahé;Grand’Anse/Praslin
SL|Sierra Leone|Sierra Leonean|Freetown/Western Area;Bo/Southern Province
SG|Singapore|Singaporean|Singapore/Central Region;Tampines/East Region;Woodlands/North Region
SK|Slovakia|Slovak|Bratislava/Bratislava Region;Košice/Košice Region;Žilina/Žilina Region
SI|Slovenia|Slovenian|Ljubljana/Central Slovenia;Maribor/Styria;Piran/Slovene Littoral
SB|Solomon Islands|Solomon Islander|Honiara/Guadalcanal;Gizo/Western Province
SO|Somalia|Somali|Mogadishu/Banaadir;Hargeisa/Somaliland
ZA|South Africa|South African|Cape Town/Western Cape;Johannesburg/Gauteng;Durban/KwaZulu-Natal;Pretoria/Gauteng
KR|South Korea|South Korean|Seoul/Seoul;Busan/Busan;Incheon/Incheon;Jeju City/Jeju;Jeonju/North Jeolla
SS|South Sudan|South Sudanese|Juba/Central Equatoria;Wau/Western Bahr el Ghazal
ES|Spain|Spanish|Seville/Andalusia;Madrid/Community of Madrid;Barcelona/Catalonia;Valencia/Valencian Community;Málaga/Andalusia;Granada/Andalusia;Córdoba/Andalusia;Cádiz/Andalusia;Bilbao/Basque Country;San Sebastián/Basque Country;Zaragoza/Aragon;Santiago de Compostela/Galicia;Oviedo/Asturias;Santander/Cantabria;Murcia/Region of Murcia;Pamplona/Navarre;Logroño/La Rioja;Cáceres/Extremadura;Palma/Balearic Islands;Las Palmas/Canary Islands;Salamanca/Castile and León;Toledo/Castile-La Mancha
LK|Sri Lanka|Sri Lankan|Colombo/Western Province;Kandy/Central Province;Galle/Southern Province;Jaffna/Northern Province
SD|Sudan|Sudanese|Khartoum/Khartoum;Port Sudan/Red Sea
SR|Suriname|Surinamese|Paramaribo/Paramaribo;Nieuw Nickerie/Nickerie
SE|Sweden|Swedish|Stockholm/Stockholm County;Gothenburg/Västra Götaland;Malmö/Scania;Uppsala/Uppsala County;Kiruna/Lapland
CH|Switzerland|Swiss|Zürich/Zürich;Geneva/Geneva;Bern/Bern;Basel/Basel-Stadt;Lausanne/Vaud;Lugano/Ticino;Lucerne/Lucerne
SY|Syria|Syrian|Damascus/Damascus;Aleppo/Aleppo;Homs/Homs;Latakia/Latakia
TW|Taiwan|Taiwanese|Taipei/Northern Taiwan;Kaohsiung/Southern Taiwan;Taichung/Central Taiwan;Tainan/Southern Taiwan
TJ|Tajikistan|Tajik|Dushanbe/Dushanbe;Khujand/Sughd;Bokhtar/Khatlon
TZ|Tanzania|Tanzanian|Dar es Salaam/Dar es Salaam;Dodoma/Dodoma;Arusha/Arusha;Zanzibar City/Zanzibar
TH|Thailand|Thai|Bangkok/Bangkok;Chiang Mai/Chiang Mai;Phuket/Phuket;Khon Kaen/Isan
TL|Timor-Leste|Timorese|Dili/Dili;Baucau/Baucau
TG|Togo|Togolese|Lomé/Maritime;Kpalimé/Plateaux
TO|Tonga|Tongan|Nukuʻalofa/Tongatapu;Neiafu/Vavaʻu
TT|Trinidad and Tobago|Trinidadian|Port of Spain/Trinidad;San Fernando/Trinidad;Scarborough/Tobago
TN|Tunisia|Tunisian|Tunis/Tunis;Sfax/Sfax;Sousse/Sousse;Bizerte/Bizerte
TR|Turkey|Turkish|Istanbul/Marmara;Ankara/Central Anatolia;Izmir/Aegean;Antalya/Mediterranean;Bursa/Marmara
TM|Turkmenistan|Turkmen|Ashgabat/Ashgabat;Mary/Mary;Turkmenabat/Lebap
TV|Tuvalu|Tuvaluan|Funafuti/Funafuti
UG|Uganda|Ugandan|Kampala/Central Region;Entebbe/Central Region;Jinja/Eastern Region
UA|Ukraine|Ukrainian|Kyiv/Kyiv;Lviv/Lviv Oblast;Odesa/Odesa Oblast;Kharkiv/Kharkiv Oblast;Dnipro/Dnipropetrovsk Oblast
AE|United Arab Emirates|Emirati|Dubai/Emirate of Dubai;Abu Dhabi/Emirate of Abu Dhabi;Sharjah/Emirate of Sharjah
GB|United Kingdom|British|London/England;Manchester/England;Liverpool/England;Bristol/England;Edinburgh/Scotland;Glasgow/Scotland;Cardiff/Wales;Belfast/Northern Ireland
US|United States|American|New York/New York;Los Angeles/California;Chicago/Illinois;Miami/Florida;San Francisco/California;Austin/Texas;Seattle/Washington;New Orleans/Louisiana;Nashville/Tennessee;Boston/Massachusetts;Honolulu/Hawaii
UY|Uruguay|Uruguayan|Montevideo/Montevideo;Punta del Este/Maldonado;Salto/Salto
UZ|Uzbekistan|Uzbek|Tashkent/Tashkent;Samarkand/Samarkand;Bukhara/Bukhara
VU|Vanuatu|Ni-Vanuatu|Port Vila/Shefa;Luganville/Sanma
VA|Vatican City|Vatican|Vatican City/Vatican City
VE|Venezuela|Venezuelan|Caracas/Capital District;Maracaibo/Zulia;Valencia/Carabobo;Mérida/Mérida
VN|Vietnam|Vietnamese|Hanoi/Red River Delta;Ho Chi Minh City/Southeast;Da Nang/South Central Coast;Huế/North Central Coast
GB-WLS|Wales|Welsh|Cardiff/South Glamorgan;Swansea/West Glamorgan;Aberystwyth/Ceredigion;Bangor/Gwynedd
YE|Yemen|Yemeni|Sana’a/Sana’a;Aden/Aden;Taiz/Taiz
ZM|Zambia|Zambian|Lusaka/Lusaka Province;Livingstone/Southern Province;Ndola/Copperbelt
ZW|Zimbabwe|Zimbabwean|Harare/Harare;Bulawayo/Bulawayo;Victoria Falls/Matabeleland North`;

export interface Country {
  code: string;
  name: string;
  /** "Spanish" */
  people: string;
  cities: { city: string; region: string }[];
}
export const COUNTRIES: readonly Country[] = TABLE.trim().split("\n").map((line) => {
  const [code, name, people, cities] = line.split("|");
  return { code, name, people, cities: cities.split(";").map((each) => { const [city, region = ""] = each.split("/"); return { city, region }; }) };
}).sort((a, b) => a.name.localeCompare(b.name));
const BY_CODE = new Map(COUNTRIES.map((each) => [each.code, each]));
export const countryOf = (code: string): Country | undefined => BY_CODE.get(code);

/** The country's name, or the user's own words. */
export const placeName = (code: string) => BY_CODE.get(code)?.name ?? code;
export const nationalityOf = (code: string) => BY_CODE.get(code)?.people ?? code;

/** Two letters become a flag. Scotland and Wales have flags of their own. */
export function flagOf(code: string): string {
  if (!BY_CODE.has(code)) return "";
  const point = (base: number, text: string) => [...text].map((letter) => String.fromCodePoint(base + letter.charCodeAt(0))).join("");
  return code.length === 2 ? point(0x1f1e6 - 65, code) : `\u{1f3f4}${point(0xe0000, code.replace("-", "").toLowerCase())}\u{e007f}`;
}

export const plain = (text: string) => text.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/[’ʻ]/g, "'");
const OTHER_NAMES: Record<string, string> = { "united states of america": "US", usa: "US", america: "US", "great britain": "GB", england: "GB", uk: "GB", "czech republic": "CZ", holland: "NL", "ivory coast": "CI", burma: "MM", turkiye: "TR", korea: "KR", uae: "AE", deutschland: "DE", espana: "ES", brasil: "BR" };

/** The country with this name, its people's name or its code. */
export function findCountry(text: string): Country | undefined {
  const wanted = plain(text.trim());
  return COUNTRIES.find(({ code, name, people }) => wanted === plain(name) || wanted === plain(people) || wanted === code.toLowerCase()) ?? countryOf(OTHER_NAMES[wanted] ?? "");
}

/** For the list while something is typed: names that begin with it first, then those that have it anywhere, also by city. */
export function searchCountries(text: string): Country[] {
  const wanted = plain(text.trim());
  if (!wanted) return [...COUNTRIES];
  const rank = ({ code, name, people, cities }: Country) => {
    const [a, b] = [plain(name), plain(people)];
    if (a.startsWith(wanted) || b.startsWith(wanted) || OTHER_NAMES[wanted] === code) return 0;
    if (a.includes(wanted) || b.includes(wanted)) return 1;
    return cities.some(({ city, region }) => plain(city).startsWith(wanted) || plain(region).startsWith(wanted)) ? 2 : 3;
  };
  return COUNTRIES.map((each) => ({ each, at: rank(each) })).filter(({ at }) => at < 3).sort((a, b) => a.at - b.at).map(({ each }) => each);
}
