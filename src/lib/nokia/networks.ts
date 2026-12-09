/**
 * GSM network codes, named as they were during the DCT3 era.
 *
 * A 7110 stores one operator logo per network code, so the MCC/MNC is what
 * decides whether a logo ever appears on screen. These are the period names
 * (BT Cellnet rather than O2, One2One rather than T-Mobile) because that is
 * what the handset and the logo files of the time refer to.
 */

export interface GsmNetwork {
  /** "MCC MNC" canonical form, e.g. "234 15" */
  code: string;
  name: string;
  country: string;
  /** later brand, where the operator was renamed */
  renamedTo?: string;
}

export const GSM_NETWORKS: GsmNetwork[] = [
  // United Kingdom
  { code: "234 10", name: "BT Cellnet", country: "UK", renamedTo: "O2" },
  { code: "234 15", name: "Vodafone UK", country: "UK" },
  { code: "234 20", name: "One2One", country: "UK", renamedTo: "T-Mobile / EE" },
  { code: "234 30", name: "Orange", country: "UK", renamedTo: "EE" },
  { code: "234 33", name: "Orange", country: "UK", renamedTo: "EE" },
  { code: "234 50", name: "Jersey Telecom", country: "UK" },
  { code: "234 55", name: "Guernsey Telecoms", country: "UK" },
  { code: "234 58", name: "Manx Telecom", country: "UK" },

  // Ireland
  { code: "272 01", name: "Eircell", country: "Ireland", renamedTo: "Vodafone" },
  { code: "272 02", name: "Esat Digifone", country: "Ireland", renamedTo: "O2" },

  // Germany
  { code: "262 01", name: "T-Mobile D1", country: "Germany" },
  { code: "262 02", name: "Vodafone D2", country: "Germany" },
  { code: "262 03", name: "E-Plus", country: "Germany" },
  { code: "262 07", name: "O2 Germany", country: "Germany" },

  // France
  { code: "208 01", name: "Itineris", country: "France", renamedTo: "Orange" },
  { code: "208 10", name: "SFR", country: "France" },
  { code: "208 20", name: "Bouygues Telecom", country: "France" },

  // Netherlands
  { code: "204 04", name: "Vodafone NL", country: "Netherlands" },
  { code: "204 08", name: "KPN", country: "Netherlands" },
  { code: "204 12", name: "Telfort", country: "Netherlands" },
  { code: "204 16", name: "Ben", country: "Netherlands", renamedTo: "T-Mobile" },

  // Italy
  { code: "222 01", name: "TIM", country: "Italy" },
  { code: "222 10", name: "Omnitel", country: "Italy", renamedTo: "Vodafone" },
  { code: "222 88", name: "Wind", country: "Italy" },

  // Spain
  { code: "214 01", name: "Vodafone ES", country: "Spain" },
  { code: "214 03", name: "Amena", country: "Spain", renamedTo: "Orange" },
  { code: "214 07", name: "Movistar", country: "Spain" },

  // Nordics
  { code: "238 01", name: "TDC Mobil", country: "Denmark" },
  { code: "240 01", name: "Telia", country: "Sweden" },
  { code: "242 01", name: "Telenor", country: "Norway" },
  { code: "244 05", name: "Radiolinja", country: "Finland", renamedTo: "Elisa" },
  { code: "244 91", name: "Sonera", country: "Finland", renamedTo: "Telia" },

  // Other
  { code: "228 01", name: "Swisscom", country: "Switzerland" },
  { code: "232 01", name: "A1", country: "Austria" },
  { code: "206 01", name: "Proximus", country: "Belgium" },
  { code: "268 01", name: "Vodafone PT", country: "Portugal" },
  { code: "505 01", name: "Telstra", country: "Australia" },
  { code: "505 02", name: "Optus", country: "Australia" },
  { code: "310 410", name: "AT&T / Cingular", country: "USA" },
  { code: "310 260", name: "T-Mobile USA", country: "USA" },
];

/** Digits only, so "234 15" / "23415" / "234-15" all compare equal. */
export function networkDigits(code?: string | null): string {
  return (code ?? "").replace(/\D/g, "");
}

/** Canonical "MCC MNC". Assumes a 3 digit MCC, which holds for GSM. */
export function formatNetworkCode(code?: string | null): string {
  const d = networkDigits(code);
  if (d.length < 4) return d;
  return `${d.slice(0, 3)} ${d.slice(3)}`;
}

export function lookupNetwork(code?: string | null): GsmNetwork | undefined {
  const d = networkDigits(code);
  if (d.length < 4) return undefined;
  const exact = GSM_NETWORKS.find((n) => networkDigits(n.code) === d);
  if (exact) return exact;
  // Some phones report a 2 digit MNC with a leading zero dropped, or vice versa.
  const mcc = d.slice(0, 3);
  const mnc = d.slice(3).replace(/^0+/, "");
  return GSM_NETWORKS.find((n) => {
    const nd = networkDigits(n.code);
    return nd.slice(0, 3) === mcc && nd.slice(3).replace(/^0+/, "") === mnc;
  });
}

/** "234 15 · Vodafone UK", or just the code when the network is unknown. */
export function describeNetwork(code?: string | null): string {
  const pretty = formatNetworkCode(code);
  if (!pretty) return "unknown";
  const net = lookupNetwork(code);
  return net ? `${pretty} · ${net.name}` : `${pretty} · unknown network`;
}

export function networkName(code?: string | null): string | undefined {
  return lookupNetwork(code)?.name;
}
