import { plain } from "./countries";

/**
 * Invented full names for every nationality: first names and family names that are usual there, put together by chance.
 * They name a character, and say nothing about how she looks. An underscore stands for a space.
 */
const TABLE = `
ES|Lucía Carmen Marta Elena Paula Alba Rocío Macarena Inés Nuria Irene Pilar Claudia Sara|Fernández Moreno Navarro Romero Ortega Castillo Serrano Molina Delgado Vidal Iglesias Medina Herrero Cano
MX|Ximena Valeria Regina Fernanda Daniela Mariana Renata Itzel Guadalupe Andrea Jimena Lupita|Hernández Ramírez Cruz Ortiz Guzmán Rojas Cárdenas Zamora Villanueva Mendoza Aguilar Trejo
CO VE EC|Valentina Camila Daniela Catalina Mariana Isabella Luisa Gabriela Manuela Natalia Paola Alejandra|Restrepo Cárdenas Ospina Rincón Zambrano Quintero Mejía Arango Paredes Salcedo Villamizar Montoya
AR UY PY|Martina Agustina Camila Julieta Florencia Milagros Rocío Guadalupe Lucila Micaela Pilar Sol|Benítez Acosta Pereyra Medina Giménez Ledesma Ferreyra Bianchi Rossi Cabrera Olivera Sosa
CU DO PR|Yadira Mariela Yanelis Lisandra Altagracia Carolina Gisela Marisol Daniela Ivelisse Amelia Beatriz|Peña Rosario Marrero Colón Santana Batista Reyes Polanco Valdés Figueroa Rosado Encarnación
CR PA GT HN SV NI|Gabriela Sofía Karla Daniela Alejandra Fabiola Marcela Andrea Xiomara Melissa Paola Ana_Lucía|Solano Zelaya Morales Alvarado Mejía Barrios Quesada Escobar Pineda Chacón Villalobos Portillo
BR|Larissa Luana Camila Rafaela Júlia Beatriz Letícia Bruna Aline Isadora Thaís Jéssica|Oliveira Almeida Ferreira Barbosa Ribeiro Carvalho Nascimento Teixeira Moreira Araújo Cardoso Monteiro
PT|Inês Mariana Leonor Beatriz Matilde Carolina Joana Rita Francisca Marta Madalena Catarina|Ferreira Carvalho Correia Marques Azevedo Teixeira Nogueira Lourenço Magalhães Figueiredo Antunes Cardoso
IT SM VA|Giulia Chiara Martina Francesca Alessia Elisa Bianca Ginevra Serena Aurora Federica Ilaria|Marchetti Colombo Ferrara Rinaldi Moretti Gallo Fontana Mancini Lombardi Santoro Caruso Pellegrini
FR MC|Camille Chloé Élise Manon Juliette Margaux Inès Clémence Léa Anaïs Maëlle Pauline|Moreau Lefèvre Girard Rousseau Mercier Chevalier Fontaine Garnier Lambert Perrin Marchand Renaud
BE|Lotte Camille Eline Manon Elise Charlotte Amber Louise Julie Marie Fleur Noémie|Peeters Janssens Maes Dubois Lambert Claes Wouters Lejeune Goossens Renard Mertens Dupont
LU|Lara Emma_Louise Anouk Joëlle Martine Nora Laurence Fabienne Michèle Liz Carole Danielle|Schmit Weber Muller Hoffmann Thill Kremer Wagener Reuter Schroeder Kieffer Majerus Faber
DE|Hannah Lena Johanna Clara Marlene Greta Katharina Leonie Frieda Annika Theresa Paulina|Schneider Becker Hartmann Vogel Brandt Seidel Lindner Kramer Winkler Neumann Albrecht Friedrich
AT|Anna_Lena Johanna Magdalena Theresa Valentina Katharina Viktoria Leonie Elisabeth Marlene Sophie Verena|Gruber Huber Steiner Moser Pichler Hofer Leitner Brunner Eder Egger Wallner Aigner
CH LI|Lena Livia Selina Nora Aline Céline Seraina Ladina Chiara Mirjam Corinne Fabienne|Keller Baumann Gerber Zimmermann Frei Brunner Widmer Bühler Favre Rochat Bernasconi Marxer
NL|Sanne Lotte Femke Noor Fleur Eva Roos Maud Anouk Marijke Fenna Willemijn|de_Vries van_den_Berg Bakker Visser Smit Mulder de_Groot Vermeulen Dekker Hoekstra van_Dijk Postma
GB|Charlotte Harriet Imogen Olivia Hazel Poppy Eleanor Phoebe Beatrice Georgia Rosalind Lydia|Ashworth Bennett Fletcher Hartley Whitfield Pemberton Marsh Ellison Thornton Barlow Kingsley Rowe
GB-SCT|Isla Eilidh Catriona Fiona Skye Ailsa Mairi Morven Kirsty Iona Rhona Lorna|MacLeod Campbell Fraser Sinclair Murray Buchanan Ferguson Drummond Mackenzie Kerr Rennie Lockhart
GB-WLS|Carys Ffion Seren Megan Rhiannon Nia Angharad Cerys Eleri Bethan Lowri Mali|Llewellyn Morgan Griffiths Pritchard Vaughan Rees Bowen Parry Howells Prosser Meredith Gethin
IE|Aoife Niamh Saoirse Ciara Maeve Róisín Orla Sinéad Gráinne Clodagh Aisling Fionnuala|Gallagher Brennan Doyle Kavanagh Nolan Fitzgerald Keane Hennessy Moriarty Tierney Byrne Mulligan
US|Emily Grace Madison Hannah Audrey Naomi Savannah Jasmine Brooke Vanessa Tessa Danielle|Carter Brooks Hayes Coleman Sullivan Bennett Ramirez Foster Nguyen Reed Harper Washington
CA|Emily Claire Mackenzie Chloé Hailey Sophie Avery Maya Brianna Geneviève Paige Jocelyn|Tremblay MacDonald Bouchard Campbell Gagnon Fraser Singh Morrison Leblanc Chan Bergeron Whitaker
AU NZ|Matilda Isla Ruby Tahlia Georgia Zoe Imogen Aroha Holly Kirra Jessica Bronte|Mitchell Harrison Walker Gardiner Sutherland Nguyen Ngata Lawson Doherty Paterson Whitlock Brennan
NO|Ingrid Sigrid Solveig Tuva Astrid Marit Silje Hedda Ragnhild Thea Kristin Vilde|Hansen Berge Haugen Solberg Lunde Bakken Moen Dahl Nygård Strand Eide Hagen
SE|Linnea Elin Maja Astrid Ebba Saga Freja Wilma Tuva Alva Signe Matilda|Lindqvist Bergström Sandberg Nyström Holm Ekström Sjöberg Lundin Åberg Hedlund Forsberg Wallin
IS|Sigríður Katrín Birta Hildur Ásdís Freyja Ragnheiður Eyrún Steinunn Auður Hekla Sóley|Jónsdóttir Einarsdóttir Magnúsdóttir Sigurðardóttir Ólafsdóttir Gunnarsdóttir Kristjánsdóttir Stefánsdóttir Pálsdóttir Árnadóttir Þórsdóttir Helgadóttir
FI|Aino Emilia Liisa Kaisa Helmi Sanna Aada Venla Iida Tuuli Elina Outi|Korhonen Virtanen Nieminen Lehtonen Salminen Heikkinen Laine Rantanen Koskinen Järvinen Mäkelä Karjalainen
EE|Kertu Maarja Liis Triin Kadri Helena Piret Anneli Eliise Grete Mari_Liis Laura|Tamm Saar Sepp Kask Mägi Rebane Ilves Pärn Koppel Kuusk Luik Lepik
LV|Līga Ieva Elza Anete Kristīne Laura Zane Madara Agnese Inese Paula Dace|Bērziņa Kalniņa Ozoliņa Liepiņa Krūmiņa Balode Eglīte Zariņa Vītola Petersone Jansone Kļaviņa
LT|Gabija Austėja Rūta Ieva Greta Ugnė Eglė Monika Miglė Kotryna Justė Viltė|Kazlauskaitė Petrauskaitė Jankauskaitė Stankevičiūtė Vasiliauskaitė Žukauskaitė Butkutė Paulauskaitė Urbonaitė Navickaitė Rimkutė Balčiūnaitė
PL|Zofia Maja Hanna Alicja Kinga Magdalena Agnieszka Aleksandra Weronika Natalia Kalina Oliwia|Wiśniewska Kowalczyk Zielińska Szymańska Dąbrowska Kaczmarek Piotrowska Jankowska Mazur Krawczyk Wróbel Pawlak
CZ|Tereza Petra Barbora Kateřina Eliška Adéla Markéta Klára Veronika Lucie Hana Zuzana|Nováková Svobodová Dvořáková Černá Procházková Kučerová Veselá Horáková Němcová Marešová Pokorná Králová
SK|Zuzana Katarína Lucia Kristína Nina Michaela Simona Ivana Barbora Natália Viera Lenka|Kováčová Horváthová Vargová Tóthová Nagyová Baloghová Molnárová Lukáčová Hudáková Šimková Kučerová Urbanová
HU|Réka Eszter Luca Dóra Zsófia Anna Boglárka Kinga Fanni Lilla Orsolya Viktória|Kovács Szabó Horváth Varga Farkas Balogh Lakatos Mészáros Simon Rácz Fekete Szilágyi
SI|Nika Eva Maja Špela Tjaša Neža Ana Urška Katja Živa Anja Petra|Novak Horvat Kovačič Krajnc Zupančič Potočnik Kos Vidmar Golob Turk Bizjak Hribar
HR|Lucija Petra Ivana Marija Ana Nika Mia Tea Antonija Iva Lana Dora|Horvat Kovačević Babić Marić Jurić Novak Knežević Vuković Matić Tomić Pavlović Blažević
MK|Elena Ana Marija Sara Teodora Biljana Ivana Simona Katerina Aleksandra Monika Jana|Petrovska Stojanovska Nikolovska Dimitrovska Trajkovska Georgievska Ristovska Angelovska Jovanovska Ilievska Mitrevska Popovska
BG|Elitsa Kalina Desislava Raya Viktoria Gergana Nevena Yoana Mila Tsvetelina Radostina Bilyana|Dimitrova Ivanova Georgieva Petrova Nikolova Todorova Stoyanova Angelova Marinova Hristova Koleva Vasileva
RO MD|Ioana Andreea Elena Bianca Mara Ilinca Ana_Maria Raluca Daria Cristina Irina Roxana|Popescu Ionescu Dumitrescu Stoica Munteanu Rusu Lungu Ciobanu Moldovan Florea Preda Stanciu
AL XK|Elira Arta Drita Besa Era Vjosa Albana Teuta Blerina Liridona Flutura Dafina|Hoxha Krasniqi Gashi Berisha Shehu Dervishi Kelmendi Leka Bajrami Hysa Morina Marku
GR CY|Eleni Katerina Danae Ioanna Myrto Despina Anastasia Vasiliki Chrysa Foteini Maria Georgia|Papadopoulou Georgiou Nikolaidou Ioannou Christodoulou Konstantinou Vasileiou Karagianni Dimitriou Pavlidou Athanasiou Makri
MT|Maria Martina Francesca Michela Claudia Rebecca Elena Daniela Kristina Graziella Marisa Ylenia|Borg Camilleri Vella Farrugia Zammit Galea Micallef Grech Attard Spiteri Cassar Mifsud
AD|Laia Júlia Meritxell Carla Núria Aina Mireia Marta Anna Clara Ariadna Montserrat|Vila Puig Areny Rossell Font Naudi Serra Casal Armengol Mora Riba Torres
RU|Daria Polina Alina Vera Ksenia Yulia Nadia Anastasia Ekaterina Svetlana Tatiana Marina|Sokolova Morozova Volkova Lebedeva Kozlova Orlova Belova Smirnova Zaitseva Vinogradova Baranova Fedorova
UA|Oksana Kateryna Yulia Solomiia Daryna Iryna Olena Zlata Khrystyna Nadiia Liudmyla Halyna|Shevchenko Kovalenko Bondarenko Tkachenko Kravchuk Melnyk Boyko Lysenko Rudenko Savchuk Hrytsenko Marchenko
BY|Alesia Volha Hanna Darya Nastassia Alena Maryna Katsiaryna Palina Yuliya Natallia Iryna|Kavalenka Novik Karpovich Zhuk Klimovich Ivanova Kazlova Marozava Savitskaya Sidarenka Haurylenka Hrynkevich
GE|Nino Tamar Mariam Salome Ketevan Natia Eka Tekla Lika Maia Nana Elene|Beridze Kapanadze Gelashvili Lomidze Maisuradze Tsiklauri Kvaratskhelia Mamulashvili Janelidze Chkheidze Nozadze Giorgadze
AM|Ani Lusine Mariam Nare Anahit Gayane Hasmik Sona Astghik Lilit Arpine Narine|Hakobyan Grigoryan Sargsyan Harutyunyan Petrosyan Karapetyan Vardanyan Avetisyan Manukyan Danielyan Ghazaryan Stepanyan
AZ|Aysel Leyla Günel Nigar Sevinj Aytan Lala Narmin Fidan Ulviyya Gulnar Turan|Aliyeva Mammadova Huseynova Guliyeva Ismayilova Hasanova Abbasova Rzayeva Jafarova Karimova Ahmadova Suleymanova
TR|Elif Zeynep Defne Ece Aylin Leyla Nil Melis Derya Büşra Selin Gizem|Yılmaz Kaya Demir Çelik Şahin Yıldız Aydın Özdemir Arslan Doğan Koç Polat
IL|Noa Tamar Maya Yael Shira Michal Adi Hila Talia Rotem Inbar Avigail|Cohen Levi Mizrahi Peretz Biton Friedman Dahan Avraham Katz Azoulay Shapira Rosen
LB SY JO PS IQ|Layla Yasmin Salma Nour Rania Hala Dina Farah Maysa Lina Reem Zeina|Haddad Khoury Nasser Mansour Saleh Darwish Khalil Hamdan Najjar Sabbagh Qasim Awad
EG SD LY|Salma Nourhan Mariam Amira Yasmin Aya Heba Dina Rania Mona Hagar Shaimaa|Hassan Ibrahim Mahmoud Abdelrahman Mostafa Soliman Farouk Elsayed Osman Ghanem Zaki Shalaby
MA DZ TN|Salma Imane Yasmine Ghita Meryem Khadija Lamia Ines Sanaa Asma Chaima Rim|Benali El_Amrani Bouzid Tazi Cherif Haddad Belkacem Alaoui Mansouri Trabelsi Ziani Berrada
SA AE KW QA BH OM|Noura Reem Shaikha Maryam Hessa Latifa Maha Amal Moza Fatima Sara Wafa|Al_Harbi Al_Mansoori Al_Otaibi Al_Balushi Al_Shehhi Al_Ghamdi Al_Kuwari Al_Dosari Al_Zaabi Al_Hashmi Al_Qahtani Al_Maqtari
IR|Shirin Laleh Parisa Nilufar Mahsa Yasaman Elnaz Sara Roya Golnaz Azadeh Niloofar|Ahmadi Hosseini Karimi Rahimi Moradi Jafari Rostami Shirazi Tehrani Kazemi Sharifi Ebrahimi
AF|Parwana Zohra Freshta Laila Shabnam Mursal Nargis Roya Farzana Madina Sahar Zarmina|Ahmadi Rahimi Karimi Noori Azizi Sadat Haidari Popal Wardak Stanekzai Yousufi Amiri
TJ|Zarina Nigora Shahnoza Mehrangez Farzona Manizha Gulnora Parvina Tahmina Sitora Madina Dilnoza|Rahimova Sharipova Nazarova Karimova Rahmonova Saidova Mirzoeva Kholova Boboeva Safarova Yusupova Davlatova
UZ|Dilnoza Gulnora Malika Nilufar Shahlo Zilola Kamola Feruza Madina Sevara Umida Nargiza|Karimova Rakhimova Yusupova Abdullaeva Ismoilova Tursunova Saidova Mirzaeva Kholmatova Nazarova Ergasheva Usmonova
KZ|Aigerim Dana Asel Madina Aliya Zhanar Ainur Kamila Togzhan Saltanat Dinara Aizhan|Nurlanova Akhmetova Omarova Suleimenova Ospanova Bekova Serikova Zhumabaeva Iskakova Kassymova Sadykova Abenova
KG|Aizada Gulnara Asel Nurgul Begimay Aida Cholpon Jyldyz Meerim Zhibek Ainura Altynai|Asanova Toktogulova Mamatova Isakova Osmonova Usenova Sydykova Bekova Abdyldaeva Kadyrova Jumabaeva Beishenova
TM|Maral Jemal Ogulsapar Aygul Selbi Bahar Gozel Oguljan Shasoltan Enesh Leyli Ayna|Annayeva Orazova Berdiyeva Nurmuhammedova Atayeva Hojayeva Amanova Durdyeva Saparova Myradova Garayeva Charyyeva
MN|Nomin Sarnai Oyuna Bolormaa Solongo Enkhtuya Anujin Khulan Tuya Altantsetseg Uyanga Nandin|Batbayar Ganbold Dorj Munkhbat Bat-Erdene Tserendorj Erdene Sukhbaatar Purev Chuluun Otgonbayar Baatar
IN|Ananya Priya Isha Kavya Meera Diya Riya Nisha Aditi Lakshmi Pooja Simran|Sharma Iyer Patel Reddy Nair Mehta Kulkarni Chatterjee Verma Joshi Menon Kaur
LK|Dilini Nadeesha Sanduni Ishara Tharushi Chamari Anusha Kavindi Hiruni Nimali Sachini Piumi|Perera Fernando Silva Jayasuriya Wijesinghe Gunawardena Rajapakse Dissanayake Bandara Kumaran Selvarajah Senanayake
BD|Nusrat Farhana Tasnim Sadia Sharmin Rumana Mim Jannat Ayesha Tahmina Sumaiya Mitu|Rahman Akter Islam Chowdhury Ahmed Khatun Hossain Begum Sultana Haque Sarkar Das
MV|Aishath Fathimath Mariyam Hawwa Shifa Aminath Nashwa Zeena Raufa Shaira Leena Yumna|Ibrahim Rasheed Naseer Waheed Shareef Moosa Hameed Latheef Saeed Zahir Adam Manik
PK|Ayesha Zara Mahnoor Sana Hira Mehwish Amna Rabia Kinza Iqra Saima Nida|Khan Malik Qureshi Siddiqui Chaudhry Ahmed Butt Mirza Sheikh Baig Hashmi Raza
CN|Mei Xinyi Jiayi Yan Lihua Wen Ying Xiaolan Yutong Jing Ruolan Siqi|Wang Li Zhang Chen Liu Zhao Huang Zhou Wu Xu Sun Lin
TW|Yi-Ting Ya-Wen Shu-Fen Chia-Ying Pei-Shan Hsin-Yi Yu-Chen Wan-Ju Mei-Ling Szu-Yu Jia-Hui Hui-Ju|Chen Lin Huang Chang Lee Wang Wu Liu Tsai Yang Hsu Cheng
HK MO|Wing_Yan Ka_Yan Hoi_Ching Mei_Ling Sze_Wan Tsz_Ching Lai_Fong Yuk_Ling Wai_Man Suet_Ying Ching_Yi Pui_Shan|Chan Wong Lam Cheung Leung Lau Ho Ng Yip Kwok Tang Tsang
SG|Hui_Min Li_Ting Nurul Priya Jia_Hui Siti Xin_Yi Shalini Mei_Fen Aisyah Kavitha Wei_Ling|Tan Lim Lee Ng Wong Goh Chua Koh Teo Ong Yeo Sim
JP|Yui Haruka Sakura Aoi Misaki Rin Naomi Emi Kaori Ayaka Nanami Chihiro|Tanaka Suzuki Yamamoto Nakamura Kobayashi Watanabe Ito Matsumoto Inoue Shimizu Hayashi Mori
KR KP|Ji-woo Seo-yeon Min-ji Ha-na Soo-jin Yu-na Eun-ji Hye-rin Da-eun Mi-kyung Ye-jin So-hee|Kim Park Choi Jung Kang Yoon Jang Lim Han Shin Seo Kwon
VN|Linh Mai Thảo Hương Lan Ngọc Trang Phương Thu Vy Quỳnh Hạnh|Nguyễn Trần Phạm Hoàng Phan Vũ Đặng Bùi Đỗ Hồ Ngô Dương
KH|Sreymom Chanthou Bopha Sophea Kunthea Sreyneang Rachana Maly Channary Dara Sokha Pisey|Sok Chea Keo Heng Chan Meas Sam Kim Long Ouk Prak Nhem
LA|Malee Khamla Bouavanh Noy Souphaphone Dalavanh Vilayphone Chanthala Phetsamone Keo Manivanh Latsamy|Sisavath Phommachanh Keovongsa Vongsa Chanthavong Souvannavong Inthavong Phanthavong Xayavong Bounyavong Sengdara Luangrath
TH|Anong Malee Ploy Kanya Siriporn Nattaya Pimchanok Suda Araya Wanida Chanida Ratana|Srisuk Saetang Chaiyasit Wongsa Thongdee Rattanakul Boonmee Suwan Phromma Jaidee Kittisak Intharat
MM|Thiri Khin Su_Su Aye_Aye May_Thu Hnin Ei_Mon Nilar Phyu_Phyu Yamin Zin_Mar Cho_Cho|Aung Win Htun Myint Kyaw Thein Oo Lwin Naing Hlaing Moe Soe
ID|Putri Dewi Intan Sari Ayu Ratna Citra Wulan Kartika Indah Melati Rani|Wijaya Santoso Lestari Hartono Pratiwi Siregar Kusuma Nasution Setiawan Utami Saragih Halim
MY BN|Aisyah Nurul Siti_Hajar Farah Mei_Yee Izzati Kavitha Nadia Liyana Hui_Ling Syafiqah Zulaikha|binti_Ismail Tan binti_Rahman Lim binti_Hassan Wong binti_Yusof Subramaniam binti_Osman Lee binti_Kamal binti_Salleh
PH|Maricel Bituin Angelica Rosalie Jasmine Liezl Kristine Marites Analyn Danica Camille Tala|Santos Reyes Bautista Dela_Cruz Villanueva Mendoza Aquino Castillo Pascual Salazar Manalo Navarro
TL|Maria Filomena Domingas Lourdes Rosita Natália Teresa Juvita Olandina Mena Celestina Aurora|Soares Pereira da_Costa Ximenes Guterres dos_Santos Belo Amaral Freitas da_Silva Sarmento Carvalho
NG|Adaeze Chiamaka Ngozi Folake Yetunde Amina Temitope Ifeoma Zainab Simisola Halima Uche|Okafor Adeyemi Bello Eze Balogun Nwosu Ibrahim Okonkwo Adebayo Musa Obi Afolabi
GH|Ama Akosua Abena Efua Esi Adwoa Yaa Afia Akua Maame Dela Naa|Mensah Owusu Boateng Asante Osei Appiah Agyeman Amoah Darko Addo Quaye Tetteh
SN GM ML GN BF NE|Awa Fatou Aminata Mariama Aïssatou Khady Ndeye Coumba Oumou Rokhaya Binta Kadiatou|Diop Ndiaye Traoré Diallo Fall Coulibaly Sow Camara Keïta Cissé Ouédraogo Barry
CI TG BJ|Adjoa Affoué Aya Mariam Akissi Sika Afi Fatoumata Akouvi Prisca Estelle Raïssa|Kouassi Koffi Yao Konaté N’Guessan Mensah Adjovi Kouamé Lawson Agbodji Bamba Houngbédji
LR SL|Fatmata Princess Hawa Isatu Comfort Mariama Patience Adama Garmai Musu Kadiatu Finda|Kamara Sesay Johnson Koroma Bangura Kollie Cooper Conteh Turay Freeman Barnes Kargbo
TD|Achta Halimé Zara Mariam Khadidja Amina Haoua Fatimé Denise Solange Hadjé Ache|Mahamat Abakar Ngarmadji Hassan Djimtola Oumar Nadjita Saleh Adoum Issa Mbaïlao Brahim
KE|Wanjiru Akinyi Makena Achieng Nyambura Chebet Wambui Atieno Zawadi Njeri Naliaka Mumbua|Kamau Otieno Mwangi Wekesa Kiprono Odhiambo Njoroge Mutua Karanja Cheruiyot Barasa Muthoni
TZ|Neema Rehema Zawadi Upendo Asha Mwanaidi Furaha Salma Tatu Happiness Subira Pendo|Mushi Juma Massawe Mrema Kimaro Mwakyusa Hamisi Lyimo Shayo Msuya Komba Swai
SO DJ|Hodan Ifrah Sagal Ayaan Fartun Hibo Ubah Nimco Deqa Idil Sahra Warsan|Abdi Warsame Farah Hassan Jama Mohamud Guled Ismail Aden Duale Yusuf Robleh
SS|Nyandeng Achol Akuol Abuk Nyakim Ajak Adut Nyaluak Ayen Yar Aluel Awut|Deng Garang Mabior Lado Akol Kuol Majok Wani Machar Chol Malual Ayuel
MG|Voahirana Hanitra Mialy Fara Lalaina Volatiana Noro Tiana Bodo Haingo Sahondra Miora|Rakotomalala Rasoanaivo Randrianarisoa Rabemananjara Andriamampianina Ratsimba Razafindrakoto Rakotonirina Ravelojaona Raharison Andrianasolo Rajaonarison
MU SC|Priya Anaïs Shalini Marie-Ange Kavita Nathalie Joëlle Divya Sandhya Corinne Vanessa Melissa|Ramsamy Payet Hoareau Seebaluck Labrosse Ramdin Larue Appadoo Morel Beeharry Laporte Lallmahomed
KM|Fatima Zalihata Halima Echati Moinaecha Nassuf Sitti Rahamatou Amina Chamsia Mariama Zahara|Said Mohamed Soilihi Abdou Hassani Ahamada Youssouf Bacar Mze Attoumane Ibrahim Combo
AG BS BB KN VC JM|Shanice Keisha Tamara Alicia Janelle Kerry-Ann Simone Latoya Davia Renee Camille Tashana|Williams Campbell Joseph Clarke Gordon Rolle Browne Brathwaite Francis Morgan Reid Grant
DM LC GD|Josette Alana Marva Kizzy Natasha Jeanelle Chantal Lisa Tessa Roxanne Shermaine Anselma|Charles Baptiste Joseph Alexander Pierre St._Rose Augustin Laurent Mitchell Jn_Baptiste Fontenelle Cuffie
TT GY SR|Anjali Shenelle Kavita Alicia Melissa Reshma Candace Indira Camille Natoya Chandra Giselle|Mohammed Persaud Ramkissoon Williams Baptiste Singh Pierre Khan Ramdeen Joseph Maharaj Pinas
BZ|Alicia Karina Shantel Marisol Jasmine Yolanda Tanya Ingrid Leilani Daisy Kimberly Rosita|Flowers Castillo Young Martinez Usher Arana Gentle Cayetano Bradley Novelo Hyde Choc
HT|Marie-Ange Fabiola Nadège Mirlande Guerline Widelene Rose-Laure Islande Esther Darline Ketsia Magalie|Jean-Baptiste Pierre-Louis Charles Desrosiers Joseph Augustin Dorvil Etienne Toussaint Saint-Fleur Celestin Lafleur
FJ|Litia Mereoni Ana Salote Priya Adi_Kula Losalini Shalini Vasiti Ranjani Unaisi Torika|Vakaloloma Tuilagi Prasad Naivalu Ravouvou Kumar Qalo Waqa Lal Tamani Koroi Chand
WS TO TV|Sina Lupe Ana Mele Tala Leilani Losa Salote Moana ʻOfa Fetu Lagi|Leota Faleolo Taufa Fifita Lemalu Vaʻa Moala Tavita Iosefa Latu Seumalo Tealofi
PG SB VU|Miriam Grace Rosa Kila Janet Anna_Rose Hitolo Nesta Delwyn Ruth Vavine Lina|Kaupa Tarere Wale Molisa Vagi Ramo Kalo Tari Waiwai Maelanga Kari Temu
UG|Nakato Namukasa Akello Mirembe Kirabo Nalubega Babirye Nansubuga Atim Apio Kyomugisha Nabirye|Okello Ssemwogerere Tumusiime Mukasa Byaruhanga Musoke Mugisha Kato Ochieng Lubega Kizza Opio
RW|Uwase Umutoni Keza Ingabire Mutesi Mukamana Teta Gikundiro Uwera Umuhoza Ishimwe Mutoni|Habimana Uwimana Mugabo Nsengiyumva Hakizimana Kayitesi Bizimana Niyonsenga Rukundo Munyaneza Gasana Ndayambaje
BI|Iradukunda Ineza Inamahoro Irakoze Kaneza Munezero Bigirimana Niyonkuru Chantal Aline Belyse Nadine|Nkurunziza Niyonzima Ndayisenga Ndikumana Ntahobari Hakizimana Nshimirimana Bukuru Barutwanayo Ndayishimiye Manirakiza Sindayigaya
ZW|Tendai Rudo Chipo Tariro Nyasha Rutendo Tsitsi Ropafadzo Nokuthula Sibongile Kudzai Vimbai|Moyo Ncube Mutasa Nyoni Tembo Chigumba Marufu Sibanda Dube Mapfumo Chikore Gumbo
ZM|Mutale Bwalya Chanda Mwila Natasha Thandiwe Chileshe Mapalo Luyando Mutinta Kasonde Namwinga|Banda Phiri Mwansa Mumba Zulu Tembo Mulenga Musonda Lungu Sakala Kapambwe Hamoonga
MW|Chimwemwe Thoko Tamanda Tiyamike Chikondi Mphatso Alinafe Tadala Yankho Ulemu Kondwani Madalitso|Banda Phiri Chirwa Mhango Kachale Nyirenda Mbewe Gondwe Kumwenda Msiska Kalua Chisale
AO|Luana Edna Isaura Celeste Teresa Anabela Yara Neusa Ivone Weza Kiesse Ginga|Domingos Neto Cardoso dos_Santos Kiala Manuel Lourenço Miguel Capita Sebastião Francisco Nzinga
MZ|Celina Isaura Celeste Teresa Graça Lurdes Anabela Dulce Yara Ivone Marta Amélia|Machava Sitoe Cossa Mondlane Chissano Macuácua Nhantumbo Tembe Langa Matusse Mabunda Cumbe
CV GW ST|Luana Edna Isaura Celeste Teresa Anabela Dulce Yara Neusa Celina Mafalda Ivone|Mendes Tavares Semedo Cardoso Pires Monteiro Vaz Lima Évora Gomes Lopes Fernandes
MR|Mariem Aïchetou Fatimetou Khadijetou Zeinabou Salma Vatma Lalla Meimouna Oumou Coumba Toutou|Mint_Ahmed Mint_Mohamed Mint_Sidi Mint_Cheikh Mint_Abdallahi Mint_Brahim Mint_Salem Ba Sow Diallo Sy Kane
DK|Freja Signe Astrid Caroline Mathilde Laura Josefine Karoline Ida Emma Clara Maren|Kristensen Mortensen Petersen Lund Møller Olsen Holm Frederiksen Nørgaard Jensen Andersen Østergaard
GL|Nivi Pipaluk Aviaja Ivalu Paninnguaq Naja Tuperna Karoline Malu Arnaq Inuk Nuka|Kristensen Petersen Rosing Heilmann Olsen Berthelsen Lynge Kleist Motzfeldt Olsvig Kreutzmann Davidsen
KI|Teresia Nei_Tabera Mereia Tarita Rosa Kaata Tekarei Roreti Taati Miriam|Tekinene Ioane Teburea Tebau Tiban Kaiea Tong Taberannang Tofiga Beniamina
NR|Lina Hilda Rosa Eidawaidi Charmaine Stella Darnelle Maria Joanna Ruby|Akua Deireragea Dabwido Adeang Scotty Harris Keke Detudamo Aingimea Waqa
MH|Kathy Hilda Emlain Neijon Lina Jorlang Rosina Kristina Daisy Evelyn|Lang Lanwi Jorju Kabua Note Zedkaia Heine Loeak Jetnil Riklon
FM|Emihner Lina Rosa Merlynn Maryann Kathy Yolanda Patricia Serleen Tina|Robert Benjamin Falcam Mori Nena Nakayama Hadley Killion Panuelo Simina
PW|Dilmei Bilung Ebil Maria Lina Dirrengulbai Uroi Hilda Sandra Kiki|Ngirmang Tellei Remengesau Nakamura Rengiil Kesolei Ngiraked Olkeriil Sumang Techur
YE|Arwa Amal Fatima Maryam Bilqis Huda Samira Nadia Afrah Ibtisam Taqwa Reem|Al_Maqtari Al_Hashidi Al_Sanani Al_Hamdani Al_Yafai Al_Qadhi Al_Amri Al_Haddad Al_Eryani Al_Shami Saleh Nasser
ET|Selam Hiwot Meron Bethlehem Tigist Rahel Makda Eden Saba Lidet Yordanos Mahlet|Tesfaye Bekele Haile Abebe Kebede Alemu Desta Girma Tadesse Assefa Mulugeta Worku
ER|Selam Feven Rahwa Winta Saba Senait Luwam Semhar Helen Yordanos Mebrat Bisrat|Gebremedhin Tekle Berhane Woldu Habte Ghebreab Tesfamariam Kidane Weldemichael Mehari Negash Araya
CM|Estelle Carine Nadège Mireille Sandrine Clarisse Solange Bénédicte Prisca Merveille Ariane Laure|Mbarga Ngono Fotso Tchoumi Kamga Atangana Essomba Njoya Nkeng Talla Mvondo Tchinda
CD CG|Grâce Merveille Divine Mireille Nadège Clarisse Prisca Bénédicte Solange Dorcas Gloria Exaucée|Ilunga Mabiala Kabongo Mukendi Moukoko Tshibanda Mbemba Kalala Makosso Malonga Mutombo Lukusa
GA|Estelle Carine Nadège Mireille Sandrine Grâce Clarisse Prisca Ornella Chancelle Murielle Edwige|Ondo Mboumba Nguema Obame Moussavou Mba Koumba Mintsa Nzoghe Bongo Essono Boussougou
CF|Nadège Clarisse Grâce Solange Bénédicte Mireille Prisca Yassi Fatime Marie-Noëlle Carine Edith|Yangana Kossi Ngaïssona Gbagba Zoungoula Mboli Ngoupandé Yakité Sakanga Bozizé Dacko Koyagbélé
GQ|María_Nsang Consuelo Trinidad Pilar Milagrosa Purificación Esperanza Anita Leticia Paloma Remedios Natividad|Obiang Nguema Mbasogo Ondo Nsue Esono Mba Ndong Oyono Bibang Ela Edu
BW|Boitumelo Naledi Kagiso Lorato Tshepo Masego Gorata Onalenna Neo Bontle Amantle Keabetswe|Mogotsi Kgosi Molefhe Tau Pule Modise Sebina Seretse Masire Moeti Kgathi Ramotswe
NA|Ndapewa Selma Hilma Helvi Ndahafo Johanna Saima Loide Penehupifo Anneli Monika Twapewa|Shikongo Nangolo Amutenya Hamutenya Beukes Iipumbu Nghipondoka Shilongo Haufiku Kapofi Katjavivi Amukwaya
ZA|Thandi Nomvula Lerato Zanele Palesa Annelise Ayanda Naledi Busisiwe Leané Refilwe Nandi|Dlamini Nkosi Mokoena van_der_Merwe Khumalo Molefe Naidoo Ndlovu Botha Mahlangu Jacobs Sithole
LS|Lerato Palesa Lineo Mpho Limpho Nthabiseng Refiloe Teboho Puleng Keneuoe Mamello Itumeleng|Mokoena Molapo Letsie Mohapi Thabane Mokhehle Moshoeshoe Ramaema Lekhanya Phiri Mofokeng Sekhonyana
SZ|Nomcebo Thandeka Nokuthula Zanele Temalangeni Sibongile Lindiwe Nonhlanhla Phumzile Nandi Gugu Tenele|Dlamini Nkosi Simelane Maseko Mamba Shongwe Nxumalo Hlophe Matsebula Zwane Mabuza Ginindza
CL|Constanza Antonia Javiera Fernanda Isidora Carolina Catalina Francisca Pía Macarena Trinidad Josefa|Fuentes Araya Sepúlveda Contreras Valdivia Espinoza Tapia Muñoz Riquelme Soto Figueroa Henríquez
PE|Milagros Rosario Ximena Fiorella Luciana Daniela Micaela Rosa Maricielo Carmen Alessandra Yesenia|Quispe Huamán Flores Mamani Salinas Vargas Chávez Rojas Ramos Paredes Cáceres Ccori
BO|Rosario Daniela Carolina Micaela Wara Nayra Jhoselin Lizeth Mariela Ximena Adriana Beatriz|Mamani Quispe Condori Choque Vargas Salinas Flores Rojas Gutiérrez Arce Vaca Tapia
BA|Amina Lejla Selma Emina Ajla Merima Amra Sabina Aida Dženana Ilma Azra|Hodžić Hadžić Delić Begić Halilović Mujić Kovačević Omerović Husić Salihović Bašić Ibrahimović
RS ME|Jovana Milica Ana Teodora Jelena Katarina Nevena Dragana Tijana Ivana Marija Sanja|Jovanović Petrović Nikolić Marković Vuković Kovačević Đorđević Stojanović Popović Ilić Radović Pavlović
NP|Sunita Anjali Pema Asmita Prerana Sabina Bipana Kritika Sushmita Nirmala Aarati Sarita|Gurung Tamang Shrestha Rai Adhikari Thapa Lama Karki Sherpa Poudel Bhattarai Magar
BT|Dechen Tshering Karma Sonam Pema Kinley Yangchen Choki Ugyen Deki Namgay Tandin|Dorji Wangmo Choden Lhamo Wangchuk Zangmo Tshomo Yangzom Penjor Dema Pelden Om
`;

/** Where the family name comes first. */
const FAMILY_FIRST = new Set(["CN", "TW", "HK", "MO", "KR", "KP", "VN", "KH"]);
type Names = { first: string[]; family: string[] };
const split = (text: string) => text.split(" ").map((each) => each.replaceAll("_", " "));
const NAMES = new Map(TABLE.trim().split("\n").flatMap((line): [string, Names][] => {
  const [codes, first, family] = line.split("|");
  return codes.split(" ").map((code) => [code, { first: split(first), family: split(family) }]);
}));
/** For a nationality in the user's own words. */
const ANYWHERE: Names = { first: split("Mara Nina Elena Maya Clara Vera Alma Lina Iris Dara Noa Selma"), family: split("Marin Lane Vale Santos Keller Novak Silva Moreau Lind Costa Adler Rey") };
export const familyFirst = (code: string | null | undefined) => FAMILY_FIRST.has(code ?? "");
export const namesFor = (code: string | null | undefined): Names => (code && NAMES.get(code)) || ANYWHERE;

/** A full name, and another one than those that are taken for as long as there is one. */
export function fullName(code: string | null | undefined, random: () => number = Math.random, taken: readonly string[] = []): string {
  const { first, family } = namesFor(code);
  const known = new Set(taken.map(plain));
  let name = "";
  for (let tries = 0; tries < 40; tries++) {
    const [given, last] = [first, family].map((all) => all[Math.floor(random() * all.length)]);
    name = code && FAMILY_FIRST.has(code) ? `${last} ${given}` : `${given} ${last}`;
    if (!known.has(plain(name))) break;
  }
  return name;
}
