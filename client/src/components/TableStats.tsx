import type { RoomStateView } from "@holdem/shared";

/**
 * Computers: the blocks beside the table, with what the header says on smaller screens. `hand` is
 * your own hand in words, "一对 K · 同花听牌": what you have, then what you are drawing to.
 */
export function TableStats({ state, street, hand }: { state: RoomStateView; street: string; hand?: string }) {
  const [made, ...draws] = (hand ?? "").split(" · ");
  const escalates = state.config.enableBlindEscalation;
  return (
    <>
      <section className={`stage stage-${state.street}`}>
        <h1 className="stage-name disp">{street}</h1>
        <div className="grid grid-cols-2 gap-2 px-3 pb-3 pt-4">
          <Blind name="小盲" amount={state.currentSmallBlind} />
          <Blind name="大盲" amount={state.currentBigBlind} />
        </div>
      </section>
      <div className="grid grid-cols-2 gap-3">
        <section className="fact">
          <small>第几局</small>
          <b className="disp">{state.handNumber || "–"}</b>
        </section>
        <section className="fact">
          <small>{escalates ? "盲注级别" : "人数"}</small>
          <b className="disp">{escalates ? state.blindLevel : `${state.players.length}/${state.config.maxPlayers}`}</b>
        </section>
      </div>
      <section className={`hand ${made ? "" : "invisible"}`}>
        <small>我的牌型</small>
        <b className="disp">{made}</b>
        {draws.length > 0 && <span>{draws.join(" · ")}</span>}
      </section>
    </>
  );
}

function Blind({ name, amount }: { name: string; amount: number }) {
  return (
    <span className={`blind disp ${amount >= 10_000 ? "!text-2xl" : ""}`}>
      <small>{name}</small>
      {amount}
    </span>
  );
}
