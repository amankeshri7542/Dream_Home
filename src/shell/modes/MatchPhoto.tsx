// "Match a photo" (v6 P3.3): photograph a paint card, a cushion or the sofa,
// and paint the room the nearest colour we have. The photo is shrunk to 64 px
// on the phone, read, and dropped: nothing is sent or saved.
import { useRef, useState } from "react";
import { matchPhoto, type ColourMatch } from "../../domain/colourMatch";
import {
  setRoomWallColor,
  roomWallPaint,
  stylePreset,
} from "../../domain/materials";
import type { Room } from "../../domain/types";
import { useEditor } from "../../editor/EditorProvider";
import { Icon } from "../../ui/icons";
import { Button } from "../../ui/primitives";

const EDGE = 64;

async function readColours(file: File): Promise<ColourMatch[]> {
  if (!file.type.startsWith("image/"))
    throw new Error("Choose a photo: a paint card, a cushion or your sofa.");
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new Error(
      "That picture couldn't be opened. Try a JPEG or PNG photo.",
    );
  }
  const scale = EDGE / Math.max(bitmap.width, bitmap.height);
  const width = Math.max(1, Math.round(bitmap.width * scale)),
    height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  try {
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx)
      throw new Error(
        "This browser can't read photos. Pick a paint from the swatches instead.",
      );
    ctx.drawImage(bitmap, 0, 0, width, height);
    return matchPhoto(
      ctx.getImageData(0, 0, width, height).data,
      width,
      height,
    );
  } finally {
    bitmap.close();
    canvas.width = canvas.height = 1;
  }
}

export function MatchPhoto({ room, floorId }: { room: Room; floorId: string }) {
  const { project, run } = useEditor();
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<
    | { kind: "idle" }
    | { kind: "reading" }
    | { kind: "found"; matches: ColourMatch[] }
    | { kind: "problem"; message: string }
  >({
    kind: "idle",
  });
  const current = roomWallPaint(room, stylePreset(project));

  async function chosen(file: File | undefined) {
    if (!file) return;
    setState({ kind: "reading" });
    try {
      const matches = await readColours(file);
      setState(
        matches.length
          ? { kind: "found", matches }
          : {
              kind: "problem",
              message:
                "We couldn't find a clear colour. Try a closer photo in daylight.",
            },
      );
    } catch (error) {
      setState({
        kind: "problem",
        message:
          error instanceof Error
            ? error.message
            : "That photo couldn't be read. Try another.",
      });
    }
  }

  return (
    <div className="dh-match">
      <input
        ref={input}
        type="file"
        accept="image/*"
        hidden
        aria-hidden
        tabIndex={-1}
        data-testid="match-photo-input"
        onChange={(event) => {
          void chosen(event.target.files?.[0]);
          event.target.value = "";
        }}
      />
      <Button
        variant="ghost"
        icon={Icon.photo}
        aria-busy={state.kind === "reading"}
        onClick={() => input.current?.click()}
      >
        {state.kind === "reading" ? "Reading the colours…" : "Match a photo"}
      </Button>
      {state.kind === "idle" && (
        <p className="dh-note">
          Photograph a paint card, a cushion or your sofa. The photo stays on
          your phone.
        </p>
      )}
      {state.kind === "problem" && (
        <p className="dh-note" role="status">
          {state.message}
        </p>
      )}
      {state.kind === "found" && (
        <div role="status">
          <ul className="dh-match-list" aria-label="Colours in your photo">
            {state.matches.map(({ colour, paint }) => (
              <li key={paint.id} className="dh-match-row">
                <span className="dh-match-pair" aria-hidden>
                  <span style={{ background: colour.hex }} />
                  <span style={{ background: paint.color }} />
                </span>
                <span className="dh-match-text">
                  <strong>{paint.label}</strong>
                  <span>
                    {paint.close ? "A close match" : "The nearest we have"}
                  </span>
                </span>
                <Button
                  variant={paint.id === current ? "quiet" : "secondary"}
                  disabled={paint.id === current}
                  aria-label={
                    paint.id === current
                      ? `${room.name} is already ${paint.label}`
                      : `Paint ${room.name} ${paint.label}`
                  }
                  onClick={() =>
                    run(
                      setRoomWallColor(project, floorId, room.id, paint.id),
                      `Paint ${room.name} to match your photo`,
                      {
                        notice: `${room.name} is ${paint.label} now, the nearest to your photo.`,
                        undoable: true,
                      },
                    )
                  }
                >
                  {paint.id === current ? "Painted" : "Paint"}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
