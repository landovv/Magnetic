import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Search, Minus, X, Square, Copy } from "lucide-react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useNav } from "../store/nav";
import { useSearch } from "../store/search";
import { inTauri } from "../lib/tauri";
import logo from "../assets/logo-solid.png";

export function TopBar() {
  const { back, forward, canBack, canForward, go } = useNav();
  const query = useSearch((s) => s.query);
  const setQuery = useSearch((s) => s.setQuery);
  const inputRef = useRef<HTMLInputElement>(null);
  const [maximized, setMaximized] = useState(false);
  const win = inTauri ? getCurrentWindow() : null;

  useEffect(() => {
    if (!win) return;
    win.isMaximized().then(setMaximized).catch(() => {});
    const unlisten = win.onResized(() => {
      win.isMaximized().then(setMaximized).catch(() => {});
    });
    return () => {
      unlisten.then((f) => f()).catch(() => {});
    };
  }, [win]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        go({ name: "search" });
        inputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go]);

  const startDrag = (e: React.MouseEvent) => {
    if (!win) return;
    const target = e.target as HTMLElement;
    if (target.closest("button, input, a, .search, .winctl")) return;
    win.startDragging().catch(() => {});
  };

  return (
    <header className="topbar" data-tauri-drag-region onMouseDown={startDrag}>
      <div className="brand">
        <img className="brand__logo" src={logo} alt="Magnetic" draggable={false} />
        <span className="brand__name">Magnetic</span>
      </div>

      <div className="topbar__center">
        <div className="history">
          <button className="iconbtn" aria-label="Назад" disabled={!canBack} onClick={back}>
            <ChevronLeft />
          </button>
          <button className="iconbtn" aria-label="Вперёд" disabled={!canForward} onClick={forward}>
            <ChevronRight />
          </button>
        </div>

        <label className="search">
          <Search size={16} />
          <input
            ref={inputRef}
            type="search"
            placeholder="Поиск по коллекции"
            aria-label="Поиск по коллекции"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              go({ name: "search" });
            }}
            onFocus={() => go({ name: "search" })}
          />
          <span className="keycap">Ctrl K</span>
        </label>
      </div>

      <div className="topbar__right">
        <div className="winctl">
          <button aria-label="Свернуть" onClick={() => win?.minimize()} disabled={!win}>
            <Minus size={16} />
          </button>
          <button
            aria-label={maximized ? "Восстановить" : "Развернуть"}
            onClick={() => win?.toggleMaximize()}
            disabled={!win}
          >
            {maximized ? <Copy size={14} /> : <Square size={14} />}
          </button>
          <button className="is-close" aria-label="Закрыть" onClick={() => win?.close()} disabled={!win}>
            <X size={16} />
          </button>
        </div>
      </div>
    </header>
  );
}
