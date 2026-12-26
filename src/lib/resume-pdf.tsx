// One plain, single-column résumé layout that applicant systems read reliably. Text only: no tables, icons or images.
import path from "node:path";
import { Document, Font, Link, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import type { Resume, ResumeEntry } from "./resume-facts";

/** The font has no rupee sign. */
const plain = (s: string) => s.replace(/₹\s?/g, "INR ");
let ready = false;
function fonts() {
  if (ready) return;
  const f = (n: string) => path.join(process.cwd(), "assets/fonts", `LiberationSans-${n}.ttf`);
  Font.register({ family: "Body", fonts: [{ src: f("Regular") }, { src: f("Bold"), fontWeight: 700 }, { src: f("Italic"), fontStyle: "italic" }] });
  Font.registerHyphenationCallback((w) => [w]); // never split a word: it breaks keyword matching
  ready = true;
}
const styles = (k: number) => StyleSheet.create({
  page: { fontFamily: "Body", fontSize: 10 * k, lineHeight: 1.35, paddingVertical: 34 * k, paddingHorizontal: 42, color: "#111" },
  name: { fontSize: 18 * k, fontWeight: 700, lineHeight: 1.2 }, head: { fontSize: 10.5 * k }, contact: { fontSize: 9 * k, color: "#333", marginTop: 2 },
  h: { fontSize: 10.5 * k, fontWeight: 700, marginTop: 9 * k, marginBottom: 3 * k, borderBottomWidth: 0.7, borderBottomColor: "#888" },
  row: { flexDirection: "row", justifyContent: "space-between" }, bold: { fontWeight: 700, flexShrink: 1, paddingRight: 8 }, date: { fontSize: 9 * k, color: "#333", flexShrink: 0 },
  sub: { fontStyle: "italic", color: "#333" }, point: { flexDirection: "row", marginTop: 1.5 * k }, dot: { width: 10 }, text: { flex: 1 }, entry: { marginBottom: 4 * k }, link: { color: "#1a4f9c", textDecoration: "none" },
});
function doc(r: Resume, k: number) {
  const s = styles(k);
  const Entry = ({ e }: { e: ResumeEntry }) => <View style={s.entry}>
    <View style={s.row} wrap={false}><Text style={s.bold}>{e.title}</Text><Text style={s.date}>{[e.start, e.end].filter(Boolean).join(" – ")}</Text></View>
    {(e.org || e.location || e.link) ? <Text style={s.sub}>{[e.org, e.location].filter(Boolean).join(", ")}{e.link ? <Link src={e.link} style={s.link}>{`${e.org || e.location ? "  " : ""}${e.link.replace(/^https?:\/\//, "")}`}</Link> : null}</Text> : null}
    {e.points.map((p, i) => <View key={i} style={s.point} wrap={false}><Text style={s.dot}>•</Text><Text style={s.text}>{plain(p.text)}</Text></View>)}
  </View>;
  const Part = ({ title, xs }: { title: string; xs: ResumeEntry[] }) => xs.length ? <View><Text style={s.h} minPresenceAhead={30}>{title}</Text>{xs.map((e) => <Entry key={e.id} e={e} />)}</View> : null;
  return <Document title={`${r.name} – Résumé`} author={r.name}><Page size="A4" style={s.page}>
    <Text style={s.name}>{r.name}</Text>
    {r.headline ? <Text style={s.head}>{r.headline}</Text> : null}
    <Text style={s.contact}>{[r.email, r.phone, r.city].filter(Boolean).join("  |  ")}</Text>
    {r.links.length ? <Text style={s.contact}>{r.links.map((l, i) => <Text key={i}>{i ? "  |  " : ""}{l.label}: <Link src={l.url} style={s.link}>{l.url.replace(/^https?:\/\/(www\.)?/, "")}</Link></Text>)}</Text> : null}
    {r.summary ? <View><Text style={s.h}>Summary</Text><Text>{plain(r.summary)}</Text></View> : null}
    <Part title="Experience" xs={r.experience} /><Part title="Projects" xs={r.projects} />
    {r.skills.length ? <View><Text style={s.h}>Skills</Text>{r.skills.map((g, i) => <Text key={i}>{g.group ? <Text style={{ fontWeight: 700 }}>{g.group}: </Text> : null}{g.items.join(", ")}</Text>)}</View> : null}
    <Part title="Education" xs={r.education} />
    {r.certifications.length ? <View><Text style={s.h}>Certifications</Text>{r.certifications.map((c, i) => <Text key={i}>{c}</Text>)}</View> : null}
  </Page></Document>;
}
const pagesIn = (b: Buffer) => (b.toString("latin1").match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length;
/** Shrinks slightly to avoid a nearly empty last page; never below 9 pt text. */
export async function resumePdf(r: Resume): Promise<{ pdf: Buffer; pages: number }> {
  fonts();
  let best: { pdf: Buffer; pages: number } | null = null;
  for (const k of [1, 0.95, 0.9]) {
    const pdf = await renderToBuffer(doc(r, k)), pages = pagesIn(pdf);
    if (!best || pages < best.pages) best = { pdf, pages };
    if (best.pages === 1) break;
  }
  return best!;
}
