import BoxDayRoute from "@/components/BoxDayRoute";

export default function BoxQuest() {
  return (
    <div>
      {/* Dec 28 (Robert): the 2-day Box Day route on top of the quest */}
      <div style={{ padding: "16px 16px 0", maxWidth: 1100, margin: "0 auto" }}><BoxDayRoute compact /></div>
      <iframe
        src={`${import.meta.env.BASE_URL}quest-hub.html`}
        style={{ width: "100%", height: "calc(100vh - 120px)", border: "none", display: "block" }}
        title="Box Quest"
      />
    </div>
  );
}
