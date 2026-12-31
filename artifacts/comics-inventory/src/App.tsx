import { useState, useEffect, useCallback } from "react";
import { DATA } from "@/data/data";
import GlobalSearch from "@/components/GlobalSearch";
import OriginalCollection from "@/pages/OriginalCollection";
import BoxKeys from "@/pages/BoxKeys";
import Calendar from "@/pages/Calendar";
import ShowPlanner from "@/pages/ShowPlanner";
import CGCStrategy from "@/pages/CGCStrategy";
import PrivateSignings from "@/pages/PrivateSignings";
import Summary from "@/pages/Summary";
import Everything from "@/pages/Everything";
import ActionPlan from "@/pages/ActionPlan";
import CollectionStats from "@/pages/CollectionStats";
import BoxTimeline from "@/pages/BoxTimeline";
import BoxVisual from "@/pages/BoxVisual";
import Oversize from "@/pages/Oversize";
import DataFixPreview from "@/pages/DataFixPreview";
import Runs from "@/pages/Runs";
import Volumes from "@/pages/Volumes";
import RunsVolumes from "@/pages/RunsVolumes";
import RecentPurchases from "@/pages/RecentPurchases";
import ReleaseTimeline from "@/pages/ReleaseTimeline";
import DataView from "@/pages/DataView";
import BoxHunt from "@/pages/BoxHunt";
import CapFalconChecklist from "@/pages/CapFalconChecklist";
import SiteMap from "@/pages/SiteMap";
import Creators from "@/pages/Creators";
import PullList from "@/pages/PullList";
import SellerDashboard from "@/pages/SellerDashboard";
import Duplicates from "@/pages/Duplicates";
import DupCheckList from "@/pages/DupCheckList";
import ComicHistory from "@/pages/ComicHistory";
import OrganizationPath from "@/pages/OrganizationPath";
import BoxLabels from "@/pages/BoxLabels";
import KeyCatalog from "@/pages/KeyCatalog";
import CoverCatalog from "@/pages/CoverCatalog";
import CoverReview from "@/pages/CoverReview";
import CreativeCredits from "@/pages/CreativeCredits";
import AdiGranov from "@/pages/AdiGranov";
import MissingCovers from "@/pages/MissingCovers";
import BoxQuest from "@/pages/BoxQuest";
import CoversByCharacter from "@/pages/CoversByCharacter";
import BoxMap from "@/pages/BoxMap";
import EbayPipeline from "@/pages/EbayPipeline";
import OpsReference from "@/pages/OpsReference";
import EbayListingGuide from "@/pages/EbayListingGuide";
import ComicRoulette from "@/pages/ComicRoulette";
import NYCCHunt from "@/pages/NYCCHunt";
import LocationCheck from "@/pages/LocationCheck";
import UnknownBoxes from "@/pages/UnknownBoxes";
import HomeBeta, { homeBetaLive } from "@/pages/HomeBeta";
import TypoCheck from "@/pages/TypoCheck";
import AbsoluteBatman from "@/pages/AbsoluteBatman";
import LifeArchive from "@/pages/LifeArchive";
import DataFix from "@/pages/DataFix";
import FixedForGood from "@/pages/FixedForGood";
import MissingYears from "@/pages/MissingYears";
import NotInGcd from "@/pages/NotInGcd";
import SoClose from "@/pages/SoClose";
import FandomFix from "@/pages/FandomFix";
import FastCovers from "@/pages/FastCovers";
import ToSlab from "@/pages/ToSlab";
import FixMode from "@/pages/FixMode";
import DataHealth from "@/pages/DataHealth";
import Audit from "@/pages/Audit";
import OldestBooks from "@/pages/OldestBooks";
import Families from "@/pages/Families";
import TitleFixes from "@/pages/TitleFixes";
import TitlePage from "@/pages/TitlePage";
import VolumeConfirm from "@/pages/VolumeConfirm";
import EditComic from "@/pages/EditComic";
import Slabbed from "@/pages/Slabbed";
import StorePreview from "@/pages/StorePreview";
import ConditionEntry from "@/pages/ConditionEntry";
import EraAudit from "@/pages/EraAudit";
import Showcase from "@/pages/Showcase";
import ArcStory from "@/pages/ArcStory";
import OfflineCovers from "@/components/OfflineCovers";
import FlaggedCount from "@/components/FlaggedCount";
import PasswordGate from "@/components/PasswordGate";
import AutoFold from "@/components/AutoFold";
import { NAV_EVENT } from "@/lib/nav";
import { Hourglass, Network, Home, BookOpen, Film, Sparkles, ClipboardList, CalendarDays, Archive, Library, Wrench, PackageSearch, Search, Dices, KeyRound, Palette, Map as MapIcon, Users, Package } from "lucide-react";
import { realBoxCount } from "@/lib/boxes";

type TabId =
  | "summary" | "showcase" | "arcs" | "everything" | "title" | "collection" | "boxkeys" | "stats" | "runs" | "runsvolumes" | "recent" | "releasetimeline" | "dataview"
  | "calendar" | "showplanner" | "cgc" | "signings" | "actionplan" | "timeline" | "boxvisual" | "oversize"
  | "hunting" | "capfalcon" | "sitemap" | "creators" | "pulllist" | "sellerdash" | "storepreview" | "slabbed" | "toslab" | "duplicates" | "dupchecklist" | "datafix" | "dfpreview" | "boxday" | "fixmode" | "audit" | "fixedforgood" | "missingyears" | "fandomfix" | "fastcovers" | "notingcd" | "soclose" | "datahealth" | "oldest" | "families" | "editcomic" | "conditionentry" | "eraaudit" | "titlefixes" | "volumeconfirm" | "history"
  | "orgpath" | "volumes" | "boxlabels" | "keycatalog" | "covercatalog" | "coverchar" | "coverreview" | "missingcovers" | "boxquest" | "boxmap"
  | "ebaypipeline" | "opsreference" | "ebaylistingguide" | "roulette" | "lifearchive" | "nycc" | "locationcheck" | "unknownboxes" | "homebeta" | "typocheck" | "absbatman" | "credits" | "granov";

export type NavParams = {
  box?: string;
  signed?: string;
  query?: string;
  publisher?: string;
  keysOnly?: string;
  title?: string;
  creative?: string;
  arc?: string;
  vol?: string;
  dupes?: string;  // "true" → Every Book filtered to duplicate copies (home Duplicates card)
  from?: string;   // "showcase" → page shows a "Back to Showcase" pill
};

const NAV = [
  // Nov 30: the old Home sub-tabs + home quick-links ARE the primary nav (one page each);
  // every other page lives under Archive, grouped by its old section.
  { id: "home", label: "Home", tabs: [{ id: "summary", label: "Home" }] },
  // Dec 28 (Robert): "4 categories of problem left ... the data fix nav should match" - the four buckets first, then the
  // two progress pages. The other fix tools live in Archive -> "Fix tools".
  { id: "datafix", label: "Data Fix", tabs: [{ id: "datafix", label: "🔗 Fandom fixes" }, { id: "boxday", label: "📦 Box Day finds" }, { id: "oversize", label: "📚 Overstuffed boxes" }, { id: "unknownboxes", label: "❓ Unknown" }, { id: "fixedforgood", label: "🎉 Fixed for good" }, { id: "datahealth", label: "📈 Data Health" }] },   // Dec 24 (Robert): second in the nav
  { id: "pulllist", label: "Pull List", tabs: [{ id: "pulllist", label: "Pull List" }] },
  { id: "timeline", label: "Timeline", tabs: [{ id: "releasetimeline", label: "Timeline" }] },
  { id: "titles", label: "Titles", tabs: [{ id: "title", label: "Titles" }] },
  { id: "families", label: "Families", tabs: [{ id: "families", label: "Families" }] },
  { id: "creators", label: "Creators", tabs: [{ id: "creators", label: "Creators" }] },
  { id: "boxday", label: "Box Day", tabs: [{ id: "boxday", label: "📦 Box Day" }] },   // Dec 21 (Robert): its own page
  { id: "oldest", label: "Oldest", tabs: [{ id: "oldest", label: "Oldest books" }] },
  { id: "unknownboxes", label: "Unknown → Box", tabs: [{ id: "unknownboxes", label: "Unknown → Box" }] },
  { id: "coverreview", label: "Cover Review", tabs: [{ id: "coverreview", label: "Cover Review" }] },
  { id: "boxhunt", label: "Box Hunt", tabs: [{ id: "hunting", label: "Box Hunt" }] },
  { id: "roulette", label: "Comic Roulette", tabs: [{ id: "roulette", label: "Comic Roulette" }] },
  { id: "keys", label: "Key Issues", tabs: [{ id: "keycatalog", label: "Key Issues" }] },
  { id: "coverart", label: "Cover Art", tabs: [{ id: "covercatalog", label: "Cover Art" }, { id: "coverchar", label: "Cover by character" }] },
  { id: "sitemap", label: "Site Map", tabs: [{ id: "sitemap", label: "Site Map" }] },
  // Dec 28 (Robert): Showcase and Arcs moved to the end of the nav
  { id: "showcase", label: "Showcase", tabs: [{ id: "showcase", label: "Showcase" }] },
  { id: "arcs", label: "Arcs", tabs: [{ id: "arcs", label: "Arcs" }] },
  {
    id: "archive",
    label: "Archive",
    tabs: [
      { id: "everything", label: "Every Book", group: "Inventory" },
      { id: "fixmode", label: "⚡ Fix mode", group: "Fix tools" },
      { id: "fandomfix", label: "🔗 Fandom will fix", group: "Fix tools" },
      { id: "audit", label: "🧭 Audit", group: "Fix tools" },
      { id: "missingyears", label: "📅 Missing years", group: "Fix tools" },
      { id: "notingcd", label: "🔎 Not in GCD", group: "Fix tools" },
      { id: "soclose", label: "🎯 So close", group: "Fix tools" },
      { id: "runsvolumes", label: "Runs & Volumes", group: "Inventory" },
      { id: "stats", label: "Stats", group: "Inventory" },
      { id: "boxvisual", label: "Box View", group: "Boxes" },
      { id: "oversize", label: "Oversize", group: "Boxes" },
      { id: "boxkeys", label: "Box Keys", group: "Boxes" },
      { id: "boxlabels", label: "Box Labels", group: "Boxes" },
      { id: "boxquest", label: "Box Quest", group: "Boxes" },
      { id: "boxmap", label: "Box Map", group: "Boxes" },
      { id: "locationcheck", label: "Where Is It?", group: "Boxes" },
      { id: "actionplan", label: "Action Plan", group: "Cleanup" },
      { id: "conditionentry", label: "Condition Entry", group: "Cleanup" },
      { id: "eraaudit", label: "Condition Audit", group: "Cleanup" },
      { id: "editcomic", label: "Edit Comic", group: "Cleanup" },
      { id: "typocheck", label: "Typo Check", group: "Cleanup" },
      { id: "duplicates", label: "Duplicates", group: "Cleanup" },
      { id: "dupchecklist", label: "Dup Hunt", group: "Cleanup" },
      { id: "missingcovers", label: "Missing Covers", group: "Cover" },
      { id: "fastcovers", label: "⚡ Fast covers", group: "Cover" },
      { id: "granov", label: "Adi Granov", group: "Deep Dive" },
      { id: "absbatman", label: "Absolute Batman", group: "Deep Dive" },
      { id: "capfalcon", label: "Cap & Falcon", group: "Deep Dive" },
      { id: "storepreview", label: "Store Preview", group: "Selling" },
      { id: "slabbed", label: "Slabbed", group: "Selling" },
      { id: "toslab", label: "🛡 To slab", group: "Selling" },
      { id: "sellerdash", label: "Seller Dashboard", group: "Selling" },
      { id: "showplanner", label: "Whatnot Shows", group: "Selling" },
      { id: "ebaylistingguide", label: "Phase 1 Listing Guide", group: "Selling" },
      { id: "ebaypipeline", label: "eBay Prices", group: "Selling" },
      { id: "collection", label: "Sales", group: "Selling" },
      { id: "nycc", label: "NYCC Hunt", group: "Older" },
      { id: "calendar", label: "Calendar", group: "Selling" },
      { id: "cgc", label: "CGC", group: "Selling" },
      { id: "signings", label: "Signings", group: "Selling" },
      { id: "orgpath", label: "Org Path", group: "Boxes" },
      { id: "volumeconfirm", label: "Volume Confirm", group: "Older" },
      { id: "titlefixes", label: "Title Fixes", group: "Older" },
      { id: "credits", label: "Creative Credits", group: "Older" },
      { id: "dataview", label: "Data View", group: "Older" },
      { id: "timeline", label: "Timeline", group: "Older" },
      { id: "opsreference", label: "Ops Reference", group: "Older" },
    ],
  },
] as const;

type SectionId = (typeof NAV)[number]["id"];

const SECTION_ICONS: Record<SectionId, React.ComponentType<{ size?: number }>> = {
  home: Home, showcase: Sparkles, arcs: BookOpen, pulllist: ClipboardList, timeline: CalendarDays, titles: Library, datafix: Wrench, boxday: Package, oldest: Hourglass, families: Network, creators: Users,
  unknownboxes: PackageSearch, coverreview: Film, boxhunt: Search, roulette: Dices, keys: KeyRound, coverart: Palette, sitemap: MapIcon,
  archive: Archive,
};

const comics = DATA.comics;
const total  = comics.length;
const signed = comics.filter(c => (c.Signed || "").toUpperCase() === "YES").length;
const keys   = comics.filter(c => (c.Key    || "").toUpperCase() === "YES").length;
const boxes  = realBoxCount(DATA.boxes);   // Dec 9: real boxes only (not the UNKNOWN placeholder)

const NYCC_DATE = new Date(2026, 9, 8, 9, 0, 0);   // NYCC 2026 — Oct 8 (Thu)

function useCountdown(target: Date) {
  const [diff, setDiff] = useState(() => target.getTime() - Date.now());
  useEffect(() => {
    const t = setInterval(() => setDiff(target.getTime() - Date.now()), 1000);
    return () => clearInterval(t);
  }, [target]);
  if (diff <= 0) return { days: 0, hours: 0, minutes: 0, seconds: 0, past: true };
  const secs = Math.floor(diff / 1000);
  return {
    days:    Math.floor(secs / 86400),
    hours:   Math.floor((secs % 86400) / 3600),
    minutes: Math.floor((secs % 3600) / 60),
    seconds: secs % 60,
    past:    false,
  };
}

export default function App() {
  const [activeSection, setActiveSection] = useState<SectionId>("home");
  const [activeTab,     setActiveTab]     = useState<TabId>("summary");
  // Dec 7: Home re-deals its random sections (showcase, picks, MVPs, arc) when it MOUNTS. Coming back to
  // an open tab or the phone's home-screen app resumes the old page without a reload, so nothing changed.
  // Now: back after 30s+ away (tab hidden / app in the background / page restored from cache) -> fresh deal.
  const [homeDeal, setHomeDeal] = useState(0);
  useEffect(() => {
    let hiddenAt = 0;
    const onVis = () => {
      if (document.visibilityState === "hidden") { hiddenAt = Date.now(); return; }
      if (hiddenAt && Date.now() - hiddenAt > 30_000) setHomeDeal(n => n + 1);
      hiddenAt = 0;
    };
    const onShow = (e: PageTransitionEvent) => { if (e.persisted) setHomeDeal(n => n + 1); };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("pageshow", onShow);
    return () => { document.removeEventListener("visibilitychange", onVis); window.removeEventListener("pageshow", onShow); };
  }, []);
  const [navParams,     setNavParams]     = useState<NavParams>({});
  const [showSearch,    setShowSearch]    = useState(false);
  const cd = useCountdown(NYCC_DATE);

  const currentSection = NAV.find(n => n.id === activeSection)!;

  const openSearch  = useCallback(() => setShowSearch(true),  []);
  const closeSearch = useCallback(() => setShowSearch(false), []);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") { e.preventDefault(); openSearch(); }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openSearch]);

  // Site-wide nav: any component can jump pages via navTo() (lib/nav) — used by
  // the (t) title badge on every cover so it works on every page, incl. Boxes.
  useEffect(() => {
    // ONE listener for "brb:navigate". Two used to share the event name: the second
    // re-navigated with only { query }, wiping params like title, so the (t) link
    // opened Cover Review unfiltered (Nov 25). Callers send params, or a bare query.
    function onNav(e: Event) {
      const d = (e as CustomEvent<{ tab: string; params?: NavParams; query?: string }>).detail;
      if (d?.tab) { navigateTo(d.tab, d.params ?? (d.query ? { query: d.query } : undefined)); window.scrollTo({ top: 0 }); }
    }
    window.addEventListener(NAV_EVENT, onNav);
    return () => window.removeEventListener(NAV_EVENT, onNav);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSection]);

  // Direct links: open the tab named in the URL hash on load (e.g. #nycc). The first
  // history entry gets its page recorded so Back can always return to it.
  useEffect(() => {
    const h = (window.location.hash || "").replace(/^#/, "");
    const ok = !!h && NAV.some(s => s.tabs.some(tb => tb.id === h));
    try { history.replaceState({ tab: ok ? h : "summary", params: {} }, "", "#" + (ok ? h : "summary")); } catch { /* ignore */ }
    if (ok) navigateTo(h, undefined, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Browser history: EVERY page change (menu, tab, (t) link, Edit, search) pushes one
  // entry holding the page AND its params, so Back / Forward / iPhone swipe step through
  // exactly what you saw - including which title or box was open (Nov 26). Before, only
  // Showcase links pushed; everything else replaced the entry, so Back left the site.
  function syncHash(t: string, params?: NavParams) {
    try {
      const cur = history.state as { tab?: string; params?: NavParams } | null;
      if (cur?.tab === t && JSON.stringify(cur.params || {}) === JSON.stringify(params || {})) return;  // no duplicate entries
      history.pushState({ tab: t, params: params || {} }, "", "#" + t);
    } catch { /* ignore */ }
  }

  useEffect(() => {
    function onPop(e: PopStateEvent) {
      const st = e.state as { tab?: string; params?: NavParams } | null;
      const h = st?.tab || (window.location.hash || "").replace(/^#/, "");
      if (h && NAV.some(s => s.tabs.some(tb => tb.id === h))) navigateTo(h, st?.params, true);
    }
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSection]);

  function navigateTo(tab: string, params?: NavParams, fromHistory = false) {
    const t = tab as TabId;
    // A page listed under Home as a shortcut AND in its own section opens in its own
    // section (with that section's sub-tabs), unless you're already in a section that has it.
    const has = (s: typeof NAV[number]) => s.tabs.some(tb => tb.id === t);
    const targetSection = (!fromHistory && has(currentSection) ? currentSection : null)
      ?? NAV.find(s => s.id !== "home" && has(s)) ?? NAV.find(has);
    if (targetSection && targetSection.id !== activeSection) {
      setActiveSection(targetSection.id as SectionId);
    }
    setNavParams(params || {});
    setActiveTab(t);
    if (!fromHistory) syncHash(t, params);
    // Start every page at the top — keeping the old scroll position dropped you
    // mid-way into search results with the first rows (e.g. a new #24) hidden.
    window.scrollTo({ top: 0 });
  }

  function handleSection(sid: SectionId) {
    setActiveSection(sid);
    const sec = NAV.find(n => n.id === sid)!;
    setActiveTab(sec.tabs[0].id as TabId);
    setNavParams({});
    syncHash(sec.tabs[0].id);
    window.scrollTo({ top: 0 });
  }

  return (
    <PasswordGate>
    <div style={{ minHeight:"100vh" }}>
      <AutoFold />
      {showSearch && <GlobalSearch onNavigate={navigateTo} onClose={closeSearch} />}

      {/* STICKY CHROME — banner + header + nav as ONE sticky block (no offset math) */}
      <div className="app-chrome">
      {/* NYCC COUNTDOWN BANNER */}
      {!cd.past && (
        <button className="event-banner" onClick={() => navigateTo("calendar")}>
          <span className="tf-label">NYCC · OCT 8–11</span>
          <span className="tf-divider">·</span>
          <span className="tf-time">{cd.days}d {cd.hours}h {String(cd.minutes).padStart(2,"0")}m {String(cd.seconds).padStart(2,"0")}s</span>
        </button>
      )}

      {/* HEADER */}
      <header className="app-header">
        <div className="logo-area">
          <button onClick={() => navigateTo("summary")} className="logo-btn">
            <img src={`${import.meta.env.BASE_URL}logo.png`} alt="BlackReadBrown" className="site-logo" />
          </button>
          <div className="app-title">Marshall Comics</div>
        </div>

        <div className="header-stats">
          <div className="stat"><span className="stat-val">{total.toLocaleString()}</span><span className="stat-lbl">Comics</span></div>
          <div className="stat"><span className="stat-val">{boxes}</span><span className="stat-lbl">Boxes</span></div>
          <div className="stat"><span className="stat-val">{keys.toLocaleString()}</span><span className="stat-lbl">Keys</span></div>
          <div className="stat"><span className="stat-val">{signed}</span><span className="stat-lbl">Signed</span></div>
        </div>

        <div className="header-actions">
          <div className="header-social">
            <a href="https://www.instagram.com/blackreadbrown" target="_blank" rel="noopener noreferrer" className="social-link ig" aria-label="Instagram">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zM12 0C8.741 0 8.333.014 7.053.072 2.695.272.273 2.69.073 7.052.014 8.333 0 8.741 0 12c0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98C8.333 23.986 8.741 24 12 24c3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98C15.668.014 15.259 0 12 0zm0 5.838a6.162 6.162 0 100 12.324 6.162 6.162 0 000-12.324zM12 16a4 4 0 110-8 4 4 0 010 8zm6.406-11.845a1.44 1.44 0 100 2.881 1.44 1.44 0 000-2.881z"/></svg>
            </a>
            <a href="https://github.com/marshallCoach/Marshallcomics" target="_blank" rel="noopener noreferrer" className="social-link gh" aria-label="GitHub">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0024 12c0-6.63-5.37-12-12-12z"/></svg>
            </a>
            <a href="https://www.whatnot.com/user/blackreadbrown" target="_blank" rel="noopener noreferrer" className="social-link wn" aria-label="Whatnot">WN</a>
            <a href="https://www.ebay.com/usr/blackreadbrown" target="_blank" rel="noopener noreferrer" className="social-link eb" aria-label="eBay">EB</a>
          </div>
          <FlaggedCount onNavigate={navigateTo} />
          <OfflineCovers />
          <button className="search-btn sitemap-btn" onClick={() => navigateTo("sitemap")} title="Site map - every page" aria-label="Site map">
            <MapIcon size={14} strokeWidth={2.5} />
            <span className="search-btn-label">Map</span>
          </button>
          <button className="search-btn" onClick={openSearch} title="Search (⌘K)">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>
            <span className="search-btn-label">Search</span>
            <kbd className="search-kbd">⌘K</kbd>
          </button>
        </div>
      </header>

      {/* MAIN NAV */}
      <div className="main-nav">
        {NAV.map(section => {
          const Icon = SECTION_ICONS[section.id as SectionId];
          return (
            <button
              key={section.id}
              className={`main-nav-btn${activeSection === section.id ? " active" : ""}`}
              onClick={() => handleSection(section.id as SectionId)}
            >
              <Icon size={13} />
              {section.label}
            </button>
          );
        })}
        {/* Dec 3: the public, shareable year-in-comics page (no sign-in needed) */}
        <button className="main-nav-btn" onClick={() => { window.location.hash = "wrapped"; }}>
          <Sparkles size={13} />Wrapped
        </button>
      </div>

      {/* SUB NAV — only when the section has more than one page */}
      {currentSection.tabs.length > 1 && (
      <nav className="tab-nav">
        {currentSection.tabs.map((tab, i) => {
          const group = (tab as { group?: string }).group;
          const prevGroup = i > 0 ? (currentSection.tabs[i - 1] as { group?: string }).group : undefined;
          const showDivider = group && group !== prevGroup;
          return (
            <div key={tab.id} style={{ display: "contents" }}>
              {showDivider && <span className="tab-group-label">{group}</span>}
              <button
                className={`tab-btn${activeTab === tab.id ? " active" : ""}`}
                onClick={() => { setActiveTab(tab.id as TabId); setNavParams({}); syncHash(tab.id); }}
              >{tab.label}</button>
            </div>
          );
        })}
      </nav>
      )}
      </div>{/* /app-chrome */}

      {/* PAGES */}
      <div className="page-content">
        {activeTab === "summary"     && (homeBetaLive() ? <HomeBeta key={homeDeal} /> : <Summary onNavigate={navigateTo} />)}
        {activeTab === "homebeta"    && <HomeBeta key={homeDeal} />}
        {activeTab === "typocheck"   && <TypoCheck />}
        {activeTab === "showcase"    && <Showcase />}
        {activeTab === "arcs"        && <ArcStory />}
        {navParams.from === "showcase" && activeTab === "coverreview" && (
          <button className="back-to-showcase" onClick={() => navigateTo("showcase")}>← Back to Showcase</button>
        )}
        {activeTab === "everything"  && (
          <Everything
            initBox={navParams.box}
            initQuery={navParams.query}
            initPublisher={navParams.publisher}
            initKeysOnly={navParams.keysOnly === "true"}
            initSignedOnly={navParams.signed === "YES"}
            initDupesOnly={navParams.dupes === "true"}
            onNavigate={navigateTo}
          />
        )}
        {activeTab === "title"       && <TitlePage initTitle={navParams.title} />}
        {activeTab === "runsvolumes" && <RunsVolumes />}
        {activeTab === "recent"      && <RecentPurchases />}
        {activeTab === "releasetimeline" && <ReleaseTimeline initTitle={navParams.title} initVol={navParams.vol} />}
        {activeTab === "runs"        && <Runs />}
        {activeTab === "volumes"     && <Volumes onNavigate={navigateTo} />}
        {activeTab === "collection"  && <OriginalCollection initSigned={navParams.signed} />}
        {activeTab === "boxkeys"     && <BoxKeys />}
        {activeTab === "calendar"    && <Calendar />}
        {activeTab === "showplanner" && <ShowPlanner />}
        {activeTab === "timeline"    && <BoxTimeline />}
        {activeTab === "boxvisual"   && <BoxVisual initBox={navParams.box} />}
        {activeTab === "oversize"    && <Oversize onNavigate={navigateTo} />}
        {activeTab === "orgpath"     && <OrganizationPath />}
        {activeTab === "boxlabels"   && <BoxLabels />}
        {activeTab === "hunting"     && <BoxHunt />}
        {activeTab === "storepreview" && <StorePreview />}
        {activeTab === "slabbed"     && <Slabbed onNavigate={navigateTo} />}
        {activeTab === "toslab"      && <ToSlab />}
        {activeTab === "sellerdash"  && <SellerDashboard />}
        {activeTab === "nycc"        && <NYCCHunt />}
        {activeTab === "locationcheck" && <LocationCheck />}
        {activeTab === "unknownboxes" && <UnknownBoxes />}
        {activeTab === "absbatman"   && <AbsoluteBatman />}
        {activeTab === "capfalcon"   && <CapFalconChecklist />}
        {activeTab === "cgc"         && <CGCStrategy />}
        {activeTab === "signings"    && <PrivateSignings />}
        {activeTab === "actionplan"  && <ActionPlan />}
        {activeTab === "stats"       && <CollectionStats onNavigate={navigateTo} />}
        {activeTab === "dataview"    && <DataView />}
        {activeTab === "editcomic"   && <EditComic initQuery={navParams.query} />}
        {activeTab === "conditionentry" && <ConditionEntry />}
        {activeTab === "eraaudit"    && <EraAudit />}
        {activeTab === "sitemap"     && <SiteMap onNavigate={navigateTo} />}
        {activeTab === "creators"    && <Creators />}
        {activeTab === "pulllist"    && <PullList />}
        {activeTab === "duplicates"    && <Duplicates onNavigate={navigateTo} />}
        {activeTab === "dupchecklist"  && <DupCheckList />}
        {activeTab === "datafix"       && <DataFix onNavigate={navigateTo} />}
        {activeTab === "dfpreview"     && <DataFixPreview />}
        {activeTab === "boxday"        && <DataFix onNavigate={navigateTo} mode="boxday" />}
        {activeTab === "fixmode"       && <FixMode />}
        {activeTab === "audit"         && <Audit />}
        {activeTab === "fixedforgood"  && <FixedForGood />}
        {activeTab === "missingyears"  && <MissingYears />}
        {activeTab === "fandomfix"     && <FandomFix />}
        {activeTab === "fastcovers"    && <FastCovers />}
        {activeTab === "notingcd"      && <NotInGcd />}
        {activeTab === "soclose"       && <SoClose />}
        {activeTab === "datahealth"    && <DataHealth />}
        {activeTab === "oldest"        && <OldestBooks />}
        {activeTab === "families"      && <Families />}
        {activeTab === "titlefixes"    && <TitleFixes />}
        {activeTab === "volumeconfirm" && <VolumeConfirm />}
        {activeTab === "history"     && <ComicHistory />}
        {activeTab === "keycatalog"  && <KeyCatalog />}
        {activeTab === "covercatalog" && <CoverCatalog />}
        {activeTab === "coverchar" && <CoversByCharacter />}
        {activeTab === "coverreview" && <CoverReview initTitle={navParams.title} initCreative={navParams.creative} initArc={navParams.arc} initVol={navParams.vol} />}
        {activeTab === "credits"     && <CreativeCredits onNavigate={navigateTo} />}
        {activeTab === "granov"      && <AdiGranov />}
        {activeTab === "missingcovers" && <MissingCovers />}
        {activeTab === "boxquest"     && <BoxQuest />}
        {activeTab === "boxmap"       && <BoxMap />}
        {activeTab === "ebaypipeline" && <EbayPipeline />}
        {activeTab === "opsreference" && <OpsReference />}
        {activeTab === "ebaylistingguide" && <EbayListingGuide />}
        {activeTab === "roulette"     && <ComicRoulette />}
        {activeTab === "lifearchive"  && <LifeArchive />}
      </div>
    </div>
    </PasswordGate>
  );
}
