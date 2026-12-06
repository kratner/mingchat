// The menu-bar panel: the thread with the phone, and a compose box. Enter sends; Shift+Enter is a new line;
// paste or drop a picture (or any file) to send it; Esc puts the panel away.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { invoke, convertFileSrc } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";

type Attachment = { name: string; mime: string | null; file: string | null; url: string | null };
type Msg = { id: string; time: number; out: boolean; text: string; attachment: Attachment | null };
type Snapshot = { msgs: Msg[]; connected: boolean; server: string; topic: string; hotkey: string };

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
        {m.text ? <div className="text"><Linked text={m.text} /></div> : null}
      </div>
      <div className="when">{m.out ? "Mac" : "Phone"} · {when(m.time)}</div>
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
  const [server, setServer] = useState("");
  const [topic, setTopic] = useState("");
  const [hotkey, setHotkey] = useState("");
  const [dropping, setDropping] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const filePick = useRef<HTMLInputElement>(null);

  function load() {
    invoke<Snapshot>("snapshot").then((s) => {
      setMsgs(s.msgs);
      setConnected(s.connected);
      setServer(s.server);
      setTopic(s.topic);
      setHotkey(s.hotkey);
    });
  }

  useEffect(() => {
    load();
    const offs = [
      listen<Msg>("chat:message", (e) =>
        setMsgs((cur) => {
          const i = cur.findIndex((m) => m.id === e.payload.id);
          if (i >= 0) { const next = cur.slice(); next[i] = e.payload; return next; }
          return cur.concat(e.payload).sort((x, y) => x.time - y.time);
        }),
      ),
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
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") invoke("hide_panel"); };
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
    invoke("set_config", { server, topic }).then(
      () => { setSettings(false); setError(""); },
      (e) => setError(String(e)),
    );
  }

  return (
    <div className={"panel" + (dropping ? " dropping" : "")}>
      <header>
        <span className="title">MingChat</span>
        <span className={"dot " + (connected ? "on" : "off")} title={connected ? "Connected" : "Offline: reconnecting"} />
        <span className="grow" />
        <button className="icon" title="Settings" onClick={() => setSettings(!settings)}>⚙︎</button>
      </header>

      {settings ? (
        <div className="settings">
          <label>Relay server<input value={server} onChange={(e) => setServer(e.target.value)} spellCheck={false} /></label>
          <label>Private topic<input value={topic} onChange={(e) => setTopic(e.target.value)} spellCheck={false} /></label>
          <p className="hint">
            On the phone: the ntfy app, subscribed to this topic on this server. The topic is the only key, so keep it to
            yourself. Open MingChat from anywhere with {hotkey.replace("Ctrl+Alt+", "⌃⌥")}.
          </p>
          <div className="row">
            <button onClick={() => navigator.clipboard.writeText(topic)}>Copy topic</button>
            <span className="grow" />
            <button onClick={() => { setSettings(false); load(); }}>Cancel</button>
            <button className="primary" onClick={saveSettings}>Save</button>
          </div>
        </div>
      ) : (
        <div className="thread" ref={list}>
          {msgs.length === 0 ? (
            <p className="empty">Nothing yet. Type a message, or paste or drop a screenshot, and it goes to your phone.</p>
          ) : (
            msgs.map((m) => <Bubble key={m.id} m={m} />)
          )}
        </div>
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
