"""Countries and cities, enough to tell "outside the countries you chose" from "not sure". Not sure is kept, never dropped."""
import re
# code: (name, Indeed site, words that place a job there)
C = {
 "IN": ("India", "in", r"india|bengaluru|bangalore|hyderabad|pune|mumbai|navi mumbai|bombay|chennai|madras|(?:new )?delhi|noida|gurugram|gurgaon|kolkata|ahmedabad|chandigarh|mohali|indore|jaipur|kochi|cochin|coimbatore|lucknow|bhubaneswar|trivandrum|thiruvananthapuram|nagpur|vadodara|surat|mysore|mysuru|visakhapatnam|vizag|bhopal|dehradun|ludhiana|nashik|patna|ranchi|raipur|kanpur|goa|ncr|thane|agra|madurai|salem|bareilly|ahmednagar|aurangabad|meerut|varanasi|allahabad|prayagraj|gwalior|jabalpur|jodhpur|udaipur|kota|ajmer|amritsar|jalandhar|panchkula|zirakpur|ghaziabad|faridabad|guwahati|vijayawada|guntur|tirupati|warangal|hubli|mangalore|mangaluru|belgaum|tiruchirappalli|trichy|tirupur|erode|vellore|pondicherry|puducherry|kozhikode|calicut|thrissur|rajkot|bhavnagar|gandhinagar|jamnagar|anand|kolhapur|solapur|sangli|amravati|jamshedpur|dhanbad|cuttack|siliguri|durgapur|asansol|jammu|srinagar|shimla|haridwar|roorkee|moradabad|aligarh|karnataka|maharashtra|telangana|tamil nadu|haryana|uttar pradesh|kerala|gujarat|west bengal|rajasthan|punjab|madhya pradesh|andhra pradesh|odisha"),
 "US": ("United States", "www", r"united states|usa|u\.s\.a?\.?|new york|san francisco|los angeles|seattle|austin|boston|chicago|denver|atlanta|dallas|houston|miami|philadelphia|san diego|san jose, ca|palo alto|mountain view|washington,? d\.?c\.?|california|texas|florida|massachusetts|colorado|illinois|north carolina|pennsylvania|virginia|ohio|michigan|arizona|[a-z .]+, (?:al|ak|az|ar|ca|co|ct|de|fl|ga|hi|id|il|ia|ks|ky|la|me|md|ma|mi|mn|ms|mo|mt|ne|nv|nh|nj|nm|ny|nc|nd|oh|ok|or|pa|ri|sc|sd|tn|tx|ut|vt|va|wa|wv|wi|wy)\b"),
 "GB": ("United Kingdom", "uk", r"united kingdom|uk|u\.k\.|great britain|england|scotland|wales|northern ireland|london|manchester|birmingham|edinburgh|glasgow|bristol|leeds|liverpool|cambridge|oxford|belfast|cardiff"),
 "CA": ("Canada", "ca", r"canada|toronto|vancouver|montr[eé]al|ottawa|calgary|edmonton|waterloo|ontario|british columbia|qu[eé]bec|alberta"),
 "AU": ("Australia", "au", r"australia|sydney|melbourne|brisbane|perth|adelaide|canberra|new south wales|queensland"),
 "NZ": ("New Zealand", "nz", r"new zealand|auckland|wellington|christchurch"),
 "IE": ("Ireland", "ie", r"(?<!northern )ireland|dublin|galway"),
 "DE": ("Germany", "de", r"germany|deutschland|berlin|munich|münchen|hamburg|frankfurt|cologne|köln|stuttgart|düsseldorf|leipzig"),
 "FR": ("France", "fr", r"france|paris|lyon|toulouse|lille|bordeaux|nantes|marseille"),
 "NL": ("Netherlands", "nl", r"netherlands|amsterdam|rotterdam|utrecht|eindhoven|the hague|den haag"),
 "ES": ("Spain", "es", r"spain|españa|madrid|barcelona|valencia|málaga|malaga|seville"),
 "PT": ("Portugal", "pt", r"portugal|lisbon|lisboa|porto\b"),
 "IT": ("Italy", "it", r"italy|italia|milan|milano|rome|roma|turin|bologna"),
 "PL": ("Poland", "pl", r"poland|polska|warsaw|krak[oó]w|wroc[lł]aw|gda[nń]sk|pozna[nń]"),
 "SE": ("Sweden", "se", r"sweden|stockholm|gothenburg|malm[oö]"),
 "CH": ("Switzerland", "ch", r"switzerland|zurich|zürich|geneva|basel|lausanne|bern\b"),
 "RO": ("Romania", "ro", r"romania|bucharest|cluj"),
 "AE": ("United Arab Emirates", "ae", r"united arab emirates|uae|u\.a\.e\.|dubai|abu dhabi|sharjah"),
 "SA": ("Saudi Arabia", "sa", r"saudi arabia|riyadh|jeddah|dammam"),
 "QA": ("Qatar", "qa", r"qatar|doha"),
 "IL": ("Israel", "il", r"israel|tel aviv|jerusalem|haifa"),
 "SG": ("Singapore", "sg", r"singapore"),
 "MY": ("Malaysia", "malaysia", r"malaysia|kuala lumpur|penang|selangor"),
 "PH": ("Philippines", "ph", r"philippines|manila|makati|cebu|taguig"),
 "ID": ("Indonesia", "id", r"indonesia|jakarta|bali\b|surabaya"),
 "VN": ("Vietnam", "vn", r"vietnam|hanoi|ho chi minh"),
 "TH": ("Thailand", "th", r"thailand|bangkok"),
 "JP": ("Japan", "jp", r"japan|tokyo|osaka|kyoto"),
 "KR": ("South Korea", "kr", r"south korea|korea|seoul"),
 "CN": ("China", "cn", r"china|beijing|shanghai|shenzhen|guangzhou"),
 "HK": ("Hong Kong", "hk", r"hong kong"),
 "PK": ("Pakistan", "pk", r"pakistan|karachi|lahore|islamabad"),
 "BD": ("Bangladesh", None, r"bangladesh|dhaka"),
 "LK": ("Sri Lanka", None, r"sri lanka|colombo"),
 "NP": ("Nepal", None, r"nepal|kathmandu"),
 "BR": ("Brazil", "br", r"brazil|brasil|s[aã]o paulo|rio de janeiro"),
 "MX": ("Mexico", "mx", r"mexico|méxico|guadalajara|monterrey"),
 "AR": ("Argentina", "ar", r"argentina|buenos aires"),
 "CO": ("Colombia", "co", r"colombia|bogot[aá]|medell[ií]n"),
 "ZA": ("South Africa", "za", r"south africa|johannesburg|cape town|durban|pretoria"),
 "NG": ("Nigeria", "ng", r"nigeria|lagos|abuja"),
 "KE": ("Kenya", None, r"kenya|nairobi"),
 "EG": ("Egypt", "eg", r"egypt|cairo"),
}
_RX = {k: re.compile(r"(?<![\w])(?:%s)(?![\w])" % v[2], re.I) for k, v in C.items()}
_CODE = re.compile(r"(?:^|[,(;/|-]\s*)(%s)(?=\s*(?:$|[),;/|-]))" % "|".join(C))
ANYWHERE = re.compile(r"worldwide|anywhere|global(?:ly)?\b|any (?:country|location|time ?zone)|all time ?zones", re.I)
REMOTE = re.compile(r"remote|work from home|\bwfh\b|telecommut|anywhere|worldwide", re.I)
REGION = {"APAC": {"IN", "AU", "NZ", "SG", "MY", "PH", "ID", "VN", "TH", "JP", "KR", "CN", "HK", "PK", "BD", "LK", "NP"}, "ASIA": {"IN", "SG", "MY", "PH", "ID", "VN", "TH", "JP", "KR", "CN", "HK", "PK", "BD", "LK", "NP"},
          "EMEA": {"GB", "IE", "DE", "FR", "NL", "ES", "PT", "IT", "PL", "SE", "CH", "RO", "AE", "SA", "QA", "IL", "ZA", "NG", "KE", "EG"}, "EUROPE": {"GB", "IE", "DE", "FR", "NL", "ES", "PT", "IT", "PL", "SE", "CH", "RO"},
          "LATAM": {"BR", "MX", "AR", "CO"}, "NORTH AMERICA": {"US", "CA", "MX"}, "AMERICAS": {"US", "CA", "MX", "BR", "AR", "CO"}}
_REGION = {k: re.compile(r"\b%s\b" % k, re.I) for k in REGION}

def name(code): return C[code][0] if code in C else code
def countries_in(text):
    """Country codes a location text points to. Empty = can't tell."""
    t = text or ""
    out = {k for k, rx in _RX.items() if rx.search(t)} | set(_CODE.findall(t))
    if re.search(r"(?<![\w.])U\.?S\.?(?!\w)", t): out.add("US")   # "US Only"; capitals, so "join us" doesn't count
    if "IN" in out and "US" in out and not re.search(r"(?i:united states)|\bUSA?\b", t): out.discard("US")   # "Pune, IN" is India, not Indiana
    for k, rx in _REGION.items():
        if rx.search(t): out |= REGION[k]
    return out

CITY_ALIAS = {"bangalore": "bengaluru", "gurgaon": "gurugram", "new delhi": "delhi", "bombay": "mumbai", "madras": "chennai", "cochin": "kochi", "trivandrum": "thiruvananthapuram", "calcutta": "kolkata", "mysore": "mysuru", "vizag": "visakhapatnam"}
_NCR = ["delhi", "noida", "gurugram", "ghaziabad", "faridabad", "ncr"]
NEAR = {"delhi ncr": _NCR, "ncr": _NCR, "mumbai": ["mumbai", "thane", "vasai", "virar", "panvel", "kalyan", "dombivli", "mira road"], "pune": ["pune", "pimpri", "chinchwad", "hinjewadi", "hinjawadi"], "london": ["london", "croydon"], "san francisco": ["san francisco", "bay area", "oakland"], "new york": ["new york", "nyc", "brooklyn", "manhattan"]}
_AREAS = set("india ncr karnataka maharashtra telangana haryana kerala gujarat rajasthan punjab odisha california texas florida massachusetts colorado illinois pennsylvania virginia ohio michigan arizona usa uk england scotland wales ontario alberta canada queensland".split()) | {"tamil nadu", "uttar pradesh", "west bengal", "madhya pradesh", "andhra pradesh", "united states", "north carolina", "united kingdom", "great britain", "northern ireland", "british columbia", "new south wales", "u.s.", "u.k."} | {v[0].lower() for v in C.values()}
def city(s):
    s = " ".join((s or "").lower().split())
    for k, v in CITY_ALIAS.items(): s = re.sub(r"\b%s\b" % k, v, s)
    return s
def in_cities(location, cities):
    loc = city(location); want = []
    for c in cities: want += NEAR.get(city(c), [city(c)])
    return any(re.search(r"(?<!\w)%s(?!\w)" % re.escape(w), loc) for w in want)
def other_city(location):
    """The first city this program knows in a location text, or None. States and countries don't count."""
    for code in countries_in(location):
        for m in _RX[code].finditer(location or "") if code in _RX else ():
            if m.group(0).lower() not in _AREAS and not re.fullmatch(r"[a-z .]+, [a-z]{2}", m.group(0), re.I): return m.group(0)
            if re.search(r", [A-Z]{2}$", m.group(0)): return m.group(0)
    return None
