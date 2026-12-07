// The reel studio: a title, a style, a mood and music, then "Make my video".
// While filming it shows each frame as it's made; then the video is ready to
// share or save, with its caption copied for the post. Lazy (its own chunk).
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { download } from "../domain/export";
import { DEFAULT_VIEW } from "../editor/state";
import { useEditor } from "../editor/EditorProvider";
import { Switch } from "../components/Controls";
import { Chips, Ring } from "../photo/PhotoStudio";
import { BADGES, homeScore } from "../insights/score";
import { vastuReport } from "../insights/vastu";
import { linkFor, shareUrl } from "../share/links";
import { liveLink } from "../share/publish";
import { reelPath } from "./path";
import { Icon } from "../ui/icons";
import { Button, Field, IconButton } from "../ui/primitives";
import {
  MOOD_MUSIC,
  MOOD_ORDER,
  MUSIC_ORDER,
  REEL_MOODS,
  REEL_MUSIC,
  REEL_STYLES,
  STYLE_ORDER,
  reelCaption,
  type Feed,
  type ReelMood,
  type ReelMusic,
  type ReelOutcome,
  type ReelProgress,
  type ReelScene,
  type ReelSettings,
  type ReelStyle,
} from "./settings";
import "../photo/photo.css";
import "./reel.css";
import { feedback } from "../ui/feedback";

type Phase =
  | { kind: "setup" }
  | { kind: "linking" }
  | { kind: "filming" }
  | { kind: "done"; blob: Blob; link: string | null; note: string; audio: boolean }
  | { kind: "failed"; light: boolean }
  | { kind: "unsupported" };

const TITLE_MAX = 40;

export default function ReelStudio({
  onClose,
  onScene,
  render,
  feed,
  onCancel,
  capture,
  onTakePhoto,
}: {
  onClose: () => void;
  /** Shows the studio's preview while choosing (null when it closes). */
  onScene: (scene: ReelScene | null) => void;
  render: (settings: ReelSettings) => Promise<ReelOutcome>;
  feed: Feed<ReelProgress | null>;
  onCancel: () => void;
  /** A picture for a new share link's preview. */
  capture: () => Promise<Blob | null>;
  onTakePhoto: () => void;
}) {
  const { state, dispatch, project, homes, notify } = useEditor();
  const [title, setTitle] = useState(project.name.slice(0, TITLE_MAX));
  const [style, setStyle] = useState<ReelStyle>("grand");
  const [mood, setMood] = useState<ReelMood>("golden");
  const [music, setMusic] = useState<ReelMusic>(MOOD_MUSIC.golden);
  const [musicPicked, setMusicPicked] = useState(false);
  const [livedIn, setLivedIn] = useState(state.view.livedIn !== false);
  const existing = linkFor(homes.activeId);
  // A new public link only when asked for; a home already shared ends with its link.
  const [showLink, setShowLink] = useState(!!existing);
  const [phase, setPhase] = useState<Phase>({ kind: "setup" });
  const progress = useSyncExternalStore(feed.subscribe, feed.get, feed.get);
  // The tours last as long as this home's walk in and rooms need, so their chips say how long.
  const seconds = useMemo(
    () => ({
      grand: Math.round(reelPath(project, { aspect: 9 / 16, style: "grand", mood: "golden", livedIn: false }).seconds),
      full: Math.round(reelPath(project, { aspect: 9 / 16, style: "full", mood: "golden", livedIn: false }).seconds),
    }),
    [project],
  );
  const styleLabel = (s: ReelStyle) =>
    s === "full" ? `Every room ${seconds.full} s` : s === "grand" ? `Grand tour ${seconds.grand} s` : REEL_STYLES[s].label;
  const url = useMemo(() => (phase.kind === "done" ? URL.createObjectURL(phase.blob) : ""), [phase]);
  // A finished video gets the happy sound.
  useEffect(() => {
    if (phase.kind === "done") feedback.success();
  }, [phase.kind]);

  useEffect(() => () => (url ? URL.revokeObjectURL(url) : undefined), [url]);
  const latest = useRef({ onScene, onCancel, filming: false });
  const filmStart = useRef(0);
  const player = useRef<HTMLVideoElement>(null);
  const [sound, setSound] = useState(false);
  useEffect(() => setSound(false), [url]);
  const fraction = progress?.fraction ?? 0;
  // Time left, once enough frames are made to judge the pace (the first shot compiles shaders).
  const left =
    phase.kind === "filming" && fraction > 0.08 && fraction < 0.97
      ? Math.max(5, Math.ceil(((performance.now() - filmStart.current) * (1 - fraction)) / fraction / 5000) * 5)
      : null;
  latest.current = { onScene, onCancel, filming: phase.kind === "filming" };

  // The live view: the finished home in the mood's light (filming takes it over, shot by shot).
  useEffect(() => {
    if (phase.kind === "filming") return;
    const light = REEL_MOODS[mood];
    latest.current.onScene({
      key: `preview:${mood}:${livedIn}`,
      hour: light.hour,
      view: { ...DEFAULT_VIEW, floor: "all", stage: 5, roof: true, cutaway: false, walls: true, labels: false, livedIn, festive: light.festive },
    });
  }, [mood, livedIn, phase.kind]);
  useEffect(() => {
    // Walking hands the camera to the walker; the studio looks from outside.
    if (state.explore === "walk") dispatch({ type: "explore", view: "orbit" });
    dispatch({ type: "camera", command: { type: "fit", subject: "home", view: "hero" } });
    return () => {
      // Closing mid-way stops the filming.
      if (latest.current.filming) latest.current.onCancel();
      latest.current.onScene(null);
    };
    // Only when the studio opens and closes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The filming canvas is the live thumbnail.
  const thumb = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = thumb.current,
      canvas = progress?.canvas;
    if (box && canvas && canvas.parentElement !== box) box.replaceChildren(canvas);
  }, [progress?.canvas, phase.kind]);

  const chooseMood = (next: ReelMood) => {
    setMood(next);
    if (!musicPicked) setMusic(MOOD_MUSIC[next]);
  };

  const make = async (light = false) => {
    let link: string | null = null;
    let note = "";
    if (showLink) {
      // Checked every time: the link must open this home as it is now.
      setPhase({ kind: "linking" });
      const res = await liveLink(project, homes.activeId, capture);
      if (res.ok) link = shareUrl(res.link.id);
      else note = `${res.message} The video ends with the Dream Home address instead.`;
    }
    filmStart.current = performance.now();
    setPhase({ kind: "filming" });
    const scored = homeScore(project, { shared: !!link, vastu: project.vastu ? (vastuReport(project)?.score ?? null) : null });
    const outcome = await render({
      score: { value: scored.score, badges: scored.badges.map((id) => BADGES[id].label) },
      title: title.trim() || project.name,
      style,
      mood,
      music,
      livedIn,
      link,
      appUrl: globalThis.location?.origin ?? "",
      light,
    });
    if ("blob" in outcome) {
      if (!outcome.audio && music !== "none") note = [note, "This device made the video without music."].filter(Boolean).join(" ");
      return setPhase({ kind: "done", blob: outcome.blob, link, note, audio: outcome.audio });
    }
    if (outcome.error === "unsupported") return setPhase({ kind: "unsupported" });
    if (outcome.error === "failed") {
      feedback.error();
      return setPhase({ kind: "failed", light });
    }
    setPhase({ kind: "setup" });
  };

  const fileName = `${(title.trim() || project.name).replace(/[^\w\s-]/g, "").trim().replace(/\s+/g, "-").toLowerCase() || "dream-home"}-video.mp4`;
  const share = (blob: Blob, link: string | null) => {
    const caption = reelCaption(link);
    const file = new File([blob], fileName, { type: "video/mp4" });
    // The caption goes on the clipboard first, ready to paste into the post. No
    // waiting: phones open the share sheet only straight after a tap.
    const copied = navigator.clipboard?.writeText(caption).then(
      () => true,
      () => false,
    ) ?? Promise.resolve(false);
    const saved = () => {
      download(blob, fileName);
      void copied.then((ok) =>
        notify(
          ok
            ? `Video saved to your downloads. The caption${link ? " with your link" : ""} is copied: paste it with the video.`
            : "Video saved to your downloads.",
          "success",
        ),
      );
    };
    if (navigator.canShare?.({ files: [file] })) {
      void copied.then((ok) => ok && notify("Caption copied. Paste it with your video.", "success"));
      navigator.share({ files: [file], title: title || project.name, text: caption }).catch((error) => {
        if (!(error instanceof DOMException && error.name === "AbortError")) saved();
      });
      return;
    }
    // This browser can't share a video file (most desktops): save it instead and say so.
    saved();
  };
  const copyLink = async (link: string) => {
    try {
      await navigator.clipboard.writeText(link);
      notify("Link copied. Paste it in WhatsApp or anywhere.", "success");
    } catch {
      notify("Press and hold the link to copy it.");
    }
  };

  return (
    <div className="dh-photo-studio dh-reel-studio" role="dialog" aria-modal="false" aria-label="Video studio">
      <div className="dh-photo-top">
        <IconButton icon={Icon.close} label="Close video studio" onClick={onClose} />
        <strong>
          <Icon.video size={18} aria-hidden /> Video
        </strong>
      </div>
      <section className="dh-photo-panel" data-inset="bottom">
        {phase.kind === "setup" && (
          <>
            <Field label="Title">
              <input
                value={title}
                maxLength={TITLE_MAX}
                placeholder={project.name}
                onChange={(e) => setTitle(e.target.value)}
                enterKeyHint="done"
              />
            </Field>
            <Chips label="Style" value={style} options={STYLE_ORDER.map((s) => ({ value: s, label: styleLabel(s) }))} onChange={setStyle} />
            <Chips label="Mood" value={mood} options={MOOD_ORDER.map((m) => ({ value: m, label: REEL_MOODS[m].label }))} onChange={chooseMood} />
            <Chips
              label="Music"
              value={music}
              options={MUSIC_ORDER.map((m) => ({ value: m, label: REEL_MUSIC[m] }))}
              onChange={(m) => {
                setMusic(m);
                setMusicPicked(true);
              }}
            />
            <Switch
              label="Lived-in details"
              description={mood === "diwali" ? "Chai, shoes and the cat, with diyas and lights" : "Shoes at the door, chai, a sleeping cat"}
              checked={livedIn}
              onChange={() => setLivedIn(!livedIn)}
            />
            <Switch
              label="Show link at the end"
              description={
                existing
                  ? "Your home’s link and a QR code close the video"
                  : "Makes a link: anyone with it can see this home in 3D"
              }
              checked={showLink}
              onChange={() => setShowLink(!showLink)}
            />
            <Button variant="primary" size="lg" full icon={Icon.video} onClick={() => void make()}>
              Make my video
            </Button>
          </>
        )}
        {phase.kind === "linking" && (
          <div className="dh-photo-progress" role="status" aria-live="polite">
            <p>{existing ? "Checking your link…" : "Making your link…"}</p>
          </div>
        )}
        {phase.kind === "filming" && (
          <div className="dh-reel-filming">
            <div className="dh-reel-thumb" ref={thumb} aria-hidden />
            <div className="dh-reel-status">
              <div role="status" aria-live="polite">
                <Ring fraction={progress?.fraction ?? 0} />
                <p>{progress?.status ?? "Getting the cameras ready…"}</p>
                {left !== null && <small className="dh-reel-left">About {left < 60 ? `${left} seconds` : `${Math.round(left / 60)} min`} left. Keep this screen open.</small>}
              </div>
              <Button variant="secondary" onClick={onCancel}>
                Cancel
              </Button>
            </div>
          </div>
        )}
        {phase.kind === "done" && (
          <div className="dh-photo-result dh-reel-result">
            <div className="dh-reel-player">
              <video
                ref={player}
                src={url}
                controls
                playsInline
                loop
                autoPlay
                muted={!sound}
                aria-label={`Video of ${title || project.name}`}
              />
              {phase.audio && !sound && (
                <Button
                  variant="secondary"
                  icon={Icon.sound}
                  className="dh-reel-sound"
                  onClick={() => {
                    setSound(true);
                    const video = player.current;
                    if (!video) return;
                    // Muted autoplay is the browser's rule; the music is in the file.
                    video.muted = false;
                    video.currentTime = 0;
                    void video.play().catch(() => undefined);
                  }}
                >
                  Play with sound
                </Button>
              )}
            </div>
            {phase.note && <p className="dh-photo-note">{phase.note}</p>}
            <div className="dh-photo-actions">
              <Button variant="primary" size="lg" icon={Icon.share} onClick={() => share(phase.blob, phase.link)}>
                Share
              </Button>
              <Button variant="secondary" size="lg" icon={Icon.download} onClick={() => download(phase.blob, fileName)}>
                Save
              </Button>
            </div>
            {phase.link && (
              <div className="dh-reel-link">
                <input readOnly value={phase.link} aria-label="Your home’s link" onFocus={(e) => e.currentTarget.select()} />
                <Button variant="secondary" icon={Icon.duplicate} onClick={() => void copyLink(phase.link!)}>
                  Copy link
                </Button>
                <a className="dh-btn dh-btn-ghost dh-btn-md" href={phase.link} target="_blank" rel="noopener noreferrer">
                  Open
                </a>
              </div>
            )}
            <p className="dh-photo-note">Sharing copies a caption to paste with it: “{reelCaption(phase.link)}”</p>
            <Button variant="ghost" full icon={Icon.sparkle} onClick={() => setPhase({ kind: "setup" })}>
              Make another
            </Button>
          </div>
        )}
        {phase.kind === "failed" && (
          <div className="dh-reel-unsupported" role="alert">
            <p>
              {phase.light
                ? "The video still didn’t finish. Close other apps and tabs, keep this screen on, and try the Quick 8 s video."
                : "The video didn’t finish. This often happens when the screen turns off or the phone runs short of memory. A lighter video usually works."}
            </p>
            {!phase.light && (
              <Button variant="primary" size="lg" full icon={Icon.video} onClick={() => void make(true)}>
                Try a lighter video
              </Button>
            )}
            {phase.light && style !== "quick" && (
              <Button
                variant="primary"
                size="lg"
                full
                icon={Icon.video}
                onClick={() => {
                  setStyle("quick");
                  setPhase({ kind: "setup" });
                }}
              >
                Choose the Quick video
              </Button>
            )}
            <Button variant="ghost" full onClick={() => setPhase({ kind: "setup" })}>
              Back
            </Button>
          </div>
        )}
        {phase.kind === "unsupported" && (
          <div className="dh-reel-unsupported">
            <p>This browser can’t make videos yet. A photo of your home is the next best thing.</p>
            <Button variant="primary" size="lg" full icon={Icon.photo} onClick={onTakePhoto}>
              Take a photo instead
            </Button>
            <Button variant="ghost" full onClick={() => setPhase({ kind: "setup" })}>
              Back
            </Button>
          </div>
        )}
      </section>
    </div>
  );
}
