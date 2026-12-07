import { useEffect, useState } from "react";
import { Download, Share2, Check } from "lucide-react";
import type { Project } from "../domain/types";
import { floorName, type Language, type Unit } from "../domain/display";
import { download, planImage, svgImage } from "../domain/export";
import { buildFinishesSvg } from "../domain/handover";
import { Segmented } from "../ui/primitives";
import { DialogHeading } from "./Controls";

/** The plan with room sizes, or the paints, floors and ceilings for the painter and tiler. */
type Page = "plan" | "finishes";
const PAGES: { value: Page; label: string }[] = [
  { value: "plan", label: "Plan" },
  { value: "finishes", label: "Paints and floors" },
];
export default function SharePlan({
  project,
  unit,
  language,
  onClose,
}: {
  project: Project;
  unit: Unit;
  language: Language;
  onClose: () => void;
}) {
  const [floorId, setFloorId] = useState(project.floors[0].id);
  const [page, setPage] = useState<Page>("plan");
  const [prepared, setPrepared] = useState<{
    project: Project;
    unit: Unit;
    floorId: string;
    page: Page;
    file: File;
    url: string;
  } | null>(null);
  const [message, setMessage] = useState("");
  const activeFloor = project.floors.some((floor) => floor.id === floorId)
    ? floorId
    : project.floors[0].id;
  const current =
    prepared?.project === project &&
    prepared.unit === unit &&
    prepared.floorId === activeFloor &&
    prepared.page === page
      ? prepared
      : null;
  const file = current?.file ?? null,
    preview = current?.url ?? "";
  useEffect(() => {
    const controller = new AbortController();
    let url = "";
    const floorNumber =
      project.floors.findIndex((floor) => floor.id === activeFloor) + 1;
    const making =
      page === "plan"
        ? planImage(project, unit, activeFloor, controller.signal)
        : Promise.resolve()
            .then(() => buildFinishesSvg(project, unit, activeFloor))
            .then((svg) =>
              svgImage(
                svg,
                `dream-home-paints-and-floors-${floorNumber}.png`,
                controller.signal,
              ),
            );
    making
      .then((file) => {
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(file);
        setPrepared({ project, unit, floorId: activeFloor, page, file, url });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setMessage(
            error instanceof Error
              ? error.message
              : "The image could not be prepared. Download the editable project file instead.",
          );
      });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [project, unit, activeFloor, page]);
  const floorLabel = floorName(
    project.floors.findIndex((floor) => floor.id === activeFloor),
  );
  const canShare =
    !!file && !!navigator.canShare && navigator.canShare({ files: [file] });
  async function share() {
    if (!file) return;
    try {
      await navigator.share({
        files: [file],
        title: "Dream-Home",
        text:
          page === "plan"
            ? "An idea for our home. Let’s talk about it."
            : "The paints, floors and ceilings for our home, room by room.",
      });
      setMessage("Sharing completed.");
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") return;
      setMessage(
        "Sharing was unavailable. Download the image and share it from your gallery.",
      );
    }
  }
  return (
    <>
      <DialogHeading
        title={"Share your home idea"}
        onClose={onClose}
        language={language}
      />
      <div className="share-body">
        <p className="supporting">
          {
            "Take the idea to your family or architect. Each floor gets a clear image with room sizes. Paints and floors lists every room’s paint, floor and ceiling for your painter and tiler."
          }
        </p>
        <Segmented
          label="What to share"
          value={page}
          options={PAGES}
          onChange={(next) => {
            setPage(next);
            setMessage("");
          }}
        />
        {project.floors.length > 1 && (
          <label className="select-label">
            Floor to share
            <select
              value={activeFloor}
              onChange={(event) => {
                setFloorId(event.target.value);
                setMessage("");
              }}
            >
              {project.floors.map((floor, index) => (
                <option key={floor.id} value={floor.id}>
                  {floorName(index)}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="share-preview">
          {preview ? (
            <img
              src={preview}
              alt={
                page === "plan"
                  ? `Preview of ${floorLabel} plan`
                  : `Preview of ${floorLabel} paints and floors`
              }
            />
          ) : (
            <span>
              {page === "plan"
                ? "Preparing this floor…"
                : "Listing the paints and floors…"}
            </span>
          )}
        </div>
        <div className="share-actions">
          {canShare && (
            <button className="primary-button" onClick={() => void share()}>
              <Share2 size={18} aria-hidden />
              {page === "plan" ? "Share this floor" : "Share this list"}
            </button>
          )}
          <button
            className={canShare ? "secondary-button" : "primary-button"}
            disabled={!file}
            onClick={() => {
              if (file) {
                download(file, file.name);
                setMessage(
                  "Image downloaded. Share it from your gallery or downloads.",
                );
              }
            }}
          >
            <Download size={18} aria-hidden />
            {page === "plan" ? "Download floor image" : "Download the list"}
          </button>
        </div>
        {message && (
          <p className="share-message" role="status">
            <Check size={16} aria-hidden />
            {message}
          </p>
        )}
        <button
          className="text-link"
          onClick={() =>
            download(
              new Blob([JSON.stringify(project, null, 2)], {
                type: "application/json",
              }),
              "dream-home.json",
            )
          }
        >
          {"Download all floors as an editable project (.json)"}
        </button>
        <p className="field-note">
          {
            "No upload or account needed. Sharing opens your phone’s own share menu when supported."
          }
        </p>
      </div>
    </>
  );
}
