// The menu-bar panel: the thread with the phone, and a compose box. Enter sends; Shift+Enter is a new line;
// paste or drop a picture (or any file) to send it; Esc puts the panel away.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { invoke, convertFileSrc } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getVersion } from "@tauri-apps/api/app";

type Attachment = { name: string; mime: string | null; file: string | null; url: string | null; sealed: boolean };
type Msg = { id: string; time: number; out: boolean; text: string; attachment: Attachment | null; plain: boolean; locked: boolean };
const PHONE_APP = "https://fourounces.live/mingchat/app/";
// The link the phone opens (or scans as a QR code) to pair: topic and key after the #, which browsers never send to
// a server. The relay server only when it isn't ntfy.sh.
function pairLink(server: string, topic: string, key: string) {
  const s = server.trim().replace(/\/+$/, "");
  return PHONE_APP + "#t=" + encodeURIComponent(topic.trim()) + "&k=" + encodeURIComponent(key.trim()) +
    (s && s !== "https://ntfy.sh" ? "&s=" + encodeURIComponent(s) : "");
}
// The safety code: eight digits worked out from the key, the same as the phone shows (phone/seal.js safetyCode;
// vector: key AAECAw…Hh8 → "8726 4955"). Matching codes mean the two share the key.
async function safetyCode(key: string): Promise<string> {
  const b64 = key.trim().replace(/-/g, "+").replace(/_/g, "/");
  if (!/^[A-Za-z0-9+/]{43}$/.test(b64)) return "";
  const raw = Uint8Array.from(atob(b64 + "="), (c) => c.charCodeAt(0));
  const tag = new TextEncoder().encode("mingchat-safety1");
  const buf = new Uint8Array(tag.length + raw.length);
  buf.set(tag);
  buf.set(raw, tag.length);
  const d = new DataView(await crypto.subtle.digest("SHA-256", buf));
  const n = String(d.getUint32(0) % 100000000).padStart(8, "0");
  return n.slice(0, 4) + " " + n.slice(4);
}

// Mirrors topic_problem in lib.rs (which has the final say when saving): the topic is the only key, so it must be
// long and varied enough that nobody else guesses or happens to pick it.
function topicProblem(t: string): string | null {
  t = t.trim();
  if (!/^[A-Za-z0-9_-]*$/.test(t)) return "Only letters, digits, - and _.";
  if (t.length < 16) return "Too short: 16 or more characters. Anyone who guesses the topic can read your messages.";
  if (new Set(t.toLowerCase()).size < 8) return "Too easy to guess: use more different characters.";
  return null;
}

type Snapshot = { msgs: Msg[]; connected: boolean; server: string; topic: string; key: string; hotkey: string; detached: boolean };

const LINK = /(https?:\/\/[^\s<>"')]+[^\s<>"').,;:!?])/g;

function Linked({ text }: { text: string }) {
  const parts = text.split(LINK);
  return (
    <>
      {parts.map((p, i) =>
        i % 2 === 1 ? (
          <a key={i} href={p} onClick={(e) => { e.preventDefault(); invoke("open_link", { url: p }); }}>{p}</a>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </>
  );
}

function when(t: number) {
  const d = new Date(t * 1000);
  const today = new Date().toDateString() === d.toDateString();
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return today ? time : d.toLocaleDateString([], { month: "short", day: "numeric" }) + " " + time;
}

function isImage(a: Attachment) {
  return (a.mime || "").indexOf("image/") === 0 || /\.(png|jpe?g|gif|webp|heic)$/i.test(a.name);
}

function toBase64(buf: ArrayBuffer) {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + 0x8000)));
  return btoa(s);
}

function Bubble({ m }: { m: Msg }) {
  const a = m.attachment;
  return (
    <div className={"msg " + (m.out ? "out" : "in")}>
      <div className="bubble">
        {a && a.file && isImage(a) ? (
          <img src={convertFileSrc(a.file)} alt={a.name} onClick={() => invoke("open_media", { path: a.file })} />
        ) : a ? (
          <button className="file" onClick={() => (a.file ? invoke("open_media", { path: a.file }) : a.url && invoke("open_link", { url: a.url }))}>
            📎 {a.name}
          </button>
        ) : null}
        {m.locked ? (
          <div className="text locked">🔒 Can't unlock this message: it was sent with a different key. Pair your phone again (⚙︎ → Pair a phone).</div>
        ) : m.text ? <div className="text"><Linked text={m.text} /></div> : null}
      </div>
      <div className="when">
        {m.out ? (navigator.userAgent.includes("Windows") ? "PC" : "Mac") : "Phone"} · {when(m.time)}
        {m.plain ? <span className="plain" title="Sent before encryption, or by an app without the key: the relay could read it"> · not encrypted</span> : null}
      </div>
    </div>
  );
}

export default function App() {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [connected, setConnected] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [settings, setSettings] = useState(false);
  const [about, setAbout] = useState(false);
  const [version, setVersion] = useState("");
  const [server, setServer] = useState("");
  const [topic, setTopic] = useState("");
  const [savedTopic, setSavedTopic] = useState("");
  const [key, setKey] = useState("");
  const [savedKey, setSavedKey] = useState("");
  const [savedServer, setSavedServer] = useState("");
  const [pairing, setPairing] = useState(false);
  const [qr, setQr] = useState("");
  const [code, setCode] = useState("");
  const [hotkey, setHotkey] = useState("");
  const [dropping, setDropping] = useState(false);
  const [detached, setDetached] = useState(false);
  const detachedRef = useRef(false);
  detachedRef.current = detached;
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const filePick = useRef<HTMLInputElement>(null);

  function load() {
    invoke<Snapshot>("snapshot").then((s) => {
      setMsgs(s.msgs);
      setConnected(s.connected);
      setServer(s.server);
      setTopic(s.topic);
      setSavedTopic(s.topic);
      setSavedServer(s.server);
      setKey(s.key);
      setSavedKey(s.key);
      setHotkey(s.hotkey);
      setDetached(s.detached);
    });
  }

  useEffect(() => {
    load();
    getVersion().then(setVersion);
    const offs = [
      listen("chat:about", () => { setSettings(false); setAbout(true); }),
      listen<Msg>("chat:message", (e) =>
        setMsgs((cur) => {
          const i = cur.findIndex((m) => m.id === e.payload.id);
          if (i >= 0) { const next = cur.slice(); next[i] = e.payload; return next; }
          return cur.concat(e.payload).sort((x, y) => x.time - y.time);
        }),
      ),
      listen<boolean>("chat:mode", (e) => setDetached(e.payload)),
      listen<{ connected: boolean }>("chat:status", (e) => setConnected(e.payload.connected)),
      listen("chat:shown", () => { setError(""); setTimeout(() => input.current && input.current.focus(), 30); }),
      getCurrentWebview().onDragDropEvent((e) => {
        const p = e.payload;
        if (p.type === "enter" || p.type === "over") setDropping(true);
        else if (p.type === "leave") setDropping(false);
        else if (p.type === "drop") {
          setDropping(false);
          p.paths.forEach((path) => run(invoke("send_file", { path, caption: null })));
        }
      }),
    ];
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape" && !detachedRef.current) invoke("hide_panel"); };
    window.addEventListener("keydown", esc);
    return () => { offs.forEach((o) => o.then((f) => f())); window.removeEventListener("keydown", esc); };
  }, []);

  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [msgs.length, settings]);

  function run(p: Promise<unknown>) {
    setSending(true);
    setError("");
    return p.then(
      () => setSending(false),
      (e) => { setSending(false); setError(String(e)); },
    );
  }

  function send() {
    const text = draft.trim();
    if (!text || sending) return;
    run(invoke("send_text", { text }).then(() => setDraft("")));
  }

  function sendBlob(name: string, blob: Blob, caption: string | null) {
    return run(blob.arrayBuffer().then((buf) => invoke("send_bytes", { name, data: toBase64(buf), caption })));
  }

  function onPaste(e: React.ClipboardEvent) {
    const items = Array.from(e.clipboardData.items).filter((i) => i.kind === "file");
    if (!items.length) return;
    e.preventDefault();
    items.forEach((item) => {
      const f = item.getAsFile();
      if (!f) return;
      const ext = (f.type.split("/")[1] || "png").replace("jpeg", "jpg");
      const stamp = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "");
      const name = f.name && f.name !== "image." + ext ? f.name : "screenshot-" + stamp + "." + ext;
      const caption = draft.trim() || null;
      sendBlob(name, f, caption).then(() => setDraft(""));
    });
  }

  function saveSettings() {
    invoke("set_config", { server, topic, key }).then(
      () => { setSettings(false); setPairing(false); setError(""); load(); },
      (e) => setError(String(e)),
    );
  }

  useEffect(() => { safetyCode(savedKey).then(setCode, () => setCode("")); }, [savedKey]);

  // The QR code shows the saved settings: what the phone pairs with has to be what this computer uses.
  useEffect(() => {
    if (!pairing || !savedKey) return;
    invoke<string>("pair_qr", { link: pairLink(savedServer, savedTopic, savedKey) }).then(setQr, (e) => setError(String(e)));
  }, [pairing, savedServer, savedTopic, savedKey]);

  return (
    <div className={"panel" + (dropping ? " dropping" : "") + (detached ? " detached" : "")}>
      <header>
        <span className="title">MingChat</span>
        <span className={"dot " + (connected ? "on" : "off")} title={connected ? "Connected" : "Offline: reconnecting"} />
        <span className="grow" />
        <button
          className="icon"
          title={detached ? "Back to the menu bar" : "Detach into a window"}
          aria-label={detached ? "Back to the menu bar" : "Detach into a window"}
          onClick={() => invoke("set_detached", { detached: !detached })}
        >
          {detached ? (
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M2 2h12v3H2zM5 8h6M8 6v7M5.5 10.5 8 13l2.5-2.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
          ) : (
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M9 2h5v5M14 2 8 8M12 10v3.5H2.5V4H6" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
          )}
        </button>
        {settings || about ? (
          <button
            className="icon"
            title="Return to Chat"
            aria-label="Return to Chat"
            onClick={() => { setAbout(false); setSettings(false); setPairing(false); setError(""); load(); }}
          >
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M2.5 3h11v7.5H7L4 13v-2.5H2.5z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" /></svg>
          </button>
        ) : (
          <button className="icon" title="Settings" aria-label="Settings" onClick={() => setSettings(true)}>⚙︎</button>
        )}
      </header>

      {about ? (
        <div className="about">
          <img src="/app-icon.png" width="72" height="72" alt="" />
          <h2>MingChat</h2>
          <p className="version">Version {version}</p>
          <p>Short messages and screenshots between your computer and your phone.</p>
          <p className="hint">A Four Ounces tool. Free, MIT licence.</p>
          <div className="row">
            <button onClick={() => invoke("open_link", { url: "https://github.com/kratner/mingchat/releases/latest" })}>Check for updates</button>
            <button onClick={() => invoke("open_link", { url: "https://fourounces.live/" })}>fourounces.live</button>
          </div>
          <div className="row">
            <span className="grow" />
            <button className="primary" onClick={() => setAbout(false)}>Done</button>
          </div>
        </div>
      ) : settings ? (
        <div className="settings">
          <div className="pair">
            <div className="row">
              <strong className="grow">Pair a phone</strong>
              <button onClick={() => setPairing(!pairing)}>{pairing ? "Hide" : "Show code"}</button>
            </div>
            {pairing ? (
              <>
                {qr ? <div className="qr" dangerouslySetInnerHTML={{ __html: qr }} /> : null}
                <p className="hint">
                  Scan it with the phone's camera, or send yourself the link, and tap Start. The code holds the key that
                  locks your messages: show it only to your own phone.
                </p>
                <div className="row">
                  <button onClick={() => navigator.clipboard.writeText(pairLink(savedServer, savedTopic, savedKey))}>Copy pairing link</button>
                </div>
              </>
            ) : (
              <p className="hint">Messages are end-to-end encrypted: the relay carries only scrambled text. Your phone needs the key once.</p>
            )}
            {code ? (
              <p className="hint">
                🔒 Safety code <b className="code">{code}</b>. Your phone shows the same code under its header when it
                has this key.
              </p>
            ) : null}
          </div>
          <label>Relay server<input value={server} onChange={(e) => setServer(e.target.value)} spellCheck={false} /></label>
          <label>Private topic<input value={topic} onChange={(e) => setTopic(e.target.value)} spellCheck={false} /></label>
          <div className="row topic-tools">
            <button onClick={() => invoke<string>("random_topic").then(setTopic)}>New random topic</button>
            <button onClick={() => invoke<string>("random_key").then(setKey)} title="Messages sent with the old key can't be read with the new one">New key</button>
          </div>
          {topicProblem(topic) ? (
            <p className="hint warn">{topicProblem(topic)} New random topic makes a safe one.</p>
          ) : topic.trim() !== savedTopic || key.trim() !== savedKey || server.trim().replace(/\/+$/, "") !== savedServer ? (
            <p className="hint warn">
              After saving, pair your phone again (and MingChat on your other computers) with the new code. The
              phone command on this computer follows along.
            </p>
          ) : null}
          <p className="hint">
            The topic and the key stay on your devices; keep them to yourself. Open MingChat from anywhere with{" "}
            {hotkey.replace("Ctrl+Alt+", "⌃⌥")}.
          </p>
          <div className="row">
            <span className="grow" />
            <button className="link" onClick={() => { setSettings(false); setAbout(true); }}>About · v{version}</button>
            <button onClick={() => { setSettings(false); setPairing(false); load(); }}>Cancel</button>
            <button className="primary" onClick={saveSettings} disabled={!!topicProblem(topic)}>Save</button>
          </div>
        </div>
      ) : (
        <>
        {code ? (
          <p className="e2e" title="Only this computer and your phone have the key. The relay sees scrambled text.">
            🔒 End-to-end encrypted · safety code <b className="code">{code}</b>
          </p>
        ) : null}
        <div className="thread" ref={list}>
          {msgs.length === 0 ? (
            <p className="empty">Nothing yet. Type a message, or paste or drop a screenshot, and it goes to your phone.</p>
          ) : (
            msgs.map((m) => <Bubble key={m.id} m={m} />)
          )}
        </div>
        </>
      )}

      {error ? <div className="error" onClick={() => setError("")}>{error}</div> : null}

      <footer>
        <button className="icon" title="Send a file or picture" onClick={() => filePick.current && filePick.current.click()}>＋</button>
        <input
          ref={filePick}
          type="file"
          hidden
          onChange={(e) => {
            const f = e.target.files && e.target.files[0];
            if (f) sendBlob(f.name, f, draft.trim() || null).then(() => setDraft(""));
            e.target.value = "";
          }}
        />
        <textarea
          ref={input}
          rows={1}
          value={draft}
          placeholder="Message your phone"
          onChange={(e) => setDraft(e.target.value)}
          onPaste={onPaste}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); }
          }}
          autoFocus
        />
        <button className="primary send" disabled={!draft.trim() || sending} onClick={send}>{sending ? "…" : "Send"}</button>
      </footer>
    </div>
  );
}
