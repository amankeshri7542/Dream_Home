import { useId, useMemo, useState } from "react";
import { furnitureCatalogItem } from "../../domain/furniture";
import {
  ownPieceFit,
  ownPiecesFor,
  parseLength,
  pieceLength,
  pieceSize,
  placeOwnPiece,
  type Size,
} from "../../domain/ownPiece";
import type { Room } from "../../domain/types";
import { useEditor } from "../../editor/EditorProvider";
import { Icon } from "../../ui/icons";
import { Button, Field } from "../../ui/primitives";

/** What families call these pieces. */
const NAMES: Record<string, string> = {
  "sofa-3": "Sofa",
  diwan: "Diwan",
  "bed-double": "Double bed",
  "bed-single": "Single bed",
  wardrobe: "Wardrobe",
  "dining-table": "Dining table",
  sideboard: "Crockery unit",
  desk: "Desk",
  "tv-panel": "TV unit",
};
const nameOf = (id: string) =>
  NAMES[id] ?? furnitureCatalogItem(id)?.label ?? "Piece";

/**
 * "Will your own piece fit?": type the size of the sofa you own (or the bed
 * you're about to buy), see whether it fits the room and where, then place it.
 */
export function OwnPiece({ room, floorId }: { room: Room; floorId: string }) {
  const editor = useEditor();
  const { project, unit } = editor;
  const pieces = useMemo(() => ownPiecesFor(room.kind), [room.kind]);
  const [piece, setPiece] = useState(pieces[0] ?? "");
  const [width, setWidth] = useState("");
  const [depth, setDepth] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [asked, setAsked] = useState<{ piece: string; size: Size } | null>(
    null,
  );
  const id = useId();
  const current = pieces.includes(piece) ? piece : pieces[0];
  // Worked out again as the room changes, so the answer is never stale.
  const fit = useMemo(
    () =>
      asked && asked.piece === current
        ? ownPieceFit(project, floorId, room.id, asked.piece, asked.size)
        : null,
    [asked, current, project, floorId, room.id],
  );
  if (!current) return null;
  const entry = furnitureCatalogItem(current);
  const name = nameOf(current);
  const lower = name.toLowerCase();
  const typical = entry ? pieceSize(entry.size, unit) : "";

  const check = () => {
    const w = parseLength(width, unit),
      d = parseLength(depth, unit);
    if ("error" in w) return fail(`Width: ${w.error}`);
    if ("error" in d) return fail(`Depth: ${d.error}`);
    setProblem(null);
    setAsked({ piece: current, size: { w: w.cm, d: d.cm } });
  };
  const fail = (message: string) => {
    setAsked(null);
    setProblem(message);
  };
  const edited = () => {
    setAsked(null);
    setProblem(null);
  };
  const place = () => {
    if (!asked) return;
    const result = placeOwnPiece(
      project,
      floorId,
      room.id,
      asked.piece,
      asked.size,
    );
    editor.run(result, `Place your ${lower}`, {
      select:
        result.ok && result.focusId
          ? { kind: "furniture", floorId, roomId: room.id, id: result.focusId }
          : undefined,
      notice: `Your ${lower} is in ${room.name}. Drag it to move it.`,
      undoable: true,
    });
    if (result.ok) setAsked(null);
  };

  return (
    <div className="dh-ownpiece">
      <Field label="Your piece">
        <select
          value={current}
          onChange={(e) => {
            setPiece(e.target.value);
            edited();
          }}
        >
          {pieces.map((p) => (
            <option key={p} value={p}>
              {nameOf(p)}
            </option>
          ))}
        </select>
      </Field>
      <div className="dh-ownpiece-size">
        <Field label="Width" hint="Side to side">
          <input
            value={width}
            placeholder={entry ? pieceLength(entry.size.w, unit) : ""}
            autoComplete="off"
            enterKeyHint="next"
            aria-describedby={`${id}-how`}
            onChange={(e) => {
              setWidth(e.target.value);
              edited();
            }}
          />
        </Field>
        <Field label="Depth" hint="Front to back">
          <input
            value={depth}
            placeholder={entry ? pieceLength(entry.size.d, unit) : ""}
            autoComplete="off"
            enterKeyHint="go"
            aria-describedby={`${id}-how`}
            onChange={(e) => {
              setDepth(e.target.value);
              edited();
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") check();
            }}
          />
        </Field>
      </div>
      <p className="dh-note" id={`${id}-how`}>
        Measure with a tape at the widest point. Write it as 6 ft 3 in, 75 in or
        190 cm. A usual {lower} is {typical}.
      </p>
      <Button icon={Icon.measure} onClick={check}>
        Will it fit?
      </Button>
      <div role="status" className="dh-ownpiece-answer">
        {problem && <p className="dh-ownpiece-no">{problem}</p>}
        {fit && asked && (
          <Answer
            fit={fit}
            name={lower}
            roomName={room.name}
            typed={pieceSize(asked.size, unit)}
            drawn={pieceSize(fit.drawn, unit)}
            insideOf={(s) => pieceSize(s, unit)}
            onPlace={place}
          />
        )}
      </div>
    </div>
  );
}

function Answer({
  fit,
  name,
  roomName,
  typed,
  drawn,
  insideOf,
  onPlace,
}: {
  fit: NonNullable<ReturnType<typeof ownPieceFit>>;
  name: string;
  roomName: string;
  typed: string;
  drawn: string;
  insideOf: (s: Size) => string;
  onPlace: () => void;
}) {
  if (fit.kind === "misfit")
    return <p className="dh-ownpiece-no">{fit.message}</p>;
  if (fit.kind === "too-big")
    return (
      <p className="dh-ownpiece-no">
        No, a {typed} {name} is too big for {roomName}. Inside, leaving a little
        gap at the walls, there's {insideOf(fit.inside)}.
      </p>
    );
  if (fit.kind === "crowded")
    return (
      <p className="dh-ownpiece-no">
        It fits {roomName}, but not around the furniture there today. Remove or
        move a piece, then check again.
      </p>
    );
  const old = fit.replaces
    ? (
        NAMES[fit.replaces.catalogId] ??
        furnitureCatalogItem(fit.replaces.catalogId)?.label ??
        "piece"
      ).toLowerCase()
    : null;
  return (
    <>
      <p className="dh-ownpiece-yes">
        <Icon.check size={18} aria-hidden />
        <span>
          {!old
            ? `Yes, it fits in ${roomName}.`
            : fit.moved
              ? `Yes, it fits, against another wall. It takes the place of the ${old}.`
              : `Yes, it fits where the ${old} is.`}
          {fit.blocksDoor && " But the only free spot is in front of a door."}
        </span>
      </p>
      {!fit.exact && (
        <p className="dh-note">
          The answer is for your real size. We can't draw a {name} quite that
          size, so it shows as {drawn}.
        </p>
      )}
      <Button variant="primary" onClick={onPlace}>
        {old ? `Swap in your ${name}` : `Place your ${name}`}
      </Button>
    </>
  );
}
