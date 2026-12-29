import BoxDayRoute from "@/components/BoxDayRoute";

// Dec 29 (Robert): Box Quest = ONE walk, top of the house first: every Box Day check + every oversize box recount,
// grouped by shelf, with a sticky "next stop" card for the phone. The old quest hub stays one tap away below.
export default function BoxQuest() {
  return (
    <div style={{ padding: "12px 12px 40px", maxWidth: 900, margin: "0 auto" }}>
      <BoxDayRoute quest />
      <details style={{ marginTop: 16 }}>
        <summary style={{ cursor: "pointer", fontWeight: 700, color: "#6e6e73" }}>The classic Box Quest hub</summary>
        <iframe src={`${import.meta.env.BASE_URL}quest-hub.html`} title="Box Quest"
          style={{ width: "100%", height: "calc(100vh - 120px)", border: "none", display: "block", marginTop: 8 }} />
      </details>
    </div>
  );
}
