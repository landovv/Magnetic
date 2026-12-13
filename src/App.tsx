import { useEffect, useState } from "react";
import { Sidebar } from "./components/Sidebar";
import { TopBar } from "./components/TopBar";
import { PlayerBar } from "./components/PlayerBar";
import { ContextMenu } from "./components/ContextMenu";
import { Snow } from "./components/Snow";
import { HomeView } from "./views/HomeView";
import { SearchView } from "./views/SearchView";
import { WaveView } from "./views/WaveView";
import { CollectionView } from "./views/CollectionView";
import { PlaylistView } from "./views/PlaylistView";
import { NowPlayingView } from "./views/NowPlayingView";
import { SettingsView } from "./views/SettingsView";
import { CabinetView } from "./views/CabinetView";
import { PeopleView } from "./views/PeopleView";
import { ProfileView } from "./views/ProfileView";
import { OnboardingView } from "./views/OnboardingView";
import { useNav } from "./store/nav";
import { usePlayer } from "./store/player";
import { useLibrary } from "./store/library";
import { useProfile } from "./store/profile";
import { useSettings } from "./store/settings";
import { useToast } from "./store/toast";
import { readPersisted, writePersisted } from "./store/persist";
import {
  registerCached,
  registerLocal,
  registerSoundCloud,
  registerSpotify,
  registerVk,
  registerYandex,
  registerYoutube,
  snapshotEntries,
} from "./data/registry";
import { startDiscordPresence } from "./lib/discord";
import { fetchYandexWave, getWaveSeen, hydrateWaveSeen } from "./lib/yandexWave";
import { resolveVkPlaylist, resolveYandexPlaylist, resolveYoutubePlaylist, type VkPlaylist } from "./lib/tauri";
import { syncYandexPlaylists } from "./lib/yandex";
import { syncYoutubePlaylists } from "./lib/youtube";
import { syncVkPlaylists } from "./lib/vk";
import { syncSpotifyPlaylists } from "./lib/spotify";
import { syncSoundcloudPlaylists } from "./lib/soundcloud";
import { getMyProfile, socialReady } from "./lib/api";
import { syncPublicPlaylists } from "./lib/shared";

/** VK's image links are signed and can expire, so re-fetch imported playlists at
 *  startup. That keeps titles and cover art current without the listener having to
 *  re-add anything, and silently keeps the old data if VK is unreachable. */
async function refreshVkCovers(playlists: VkPlaylist[]): Promise<void> {
  const { vkToken, vkUserAgent } = useSettings.getState();
  if (!vkToken.trim()) return;
  for (const pl of playlists) {
    const album = pl.id.split("_")[1] ?? "0";
    const link =
      album && album !== "0"
        ? `https://vk.com/music/playlist/${pl.owner}_${album}`
        : `https://vk.com/audios${pl.owner}`;
    try {
      const fresh = await resolveVkPlaylist(link, vkToken, vkUserAgent || undefined);
      useLibrary.getState().addVkPlaylist(fresh);
    } catch {
      // VK unreachable: keep what we have and try again next launch.
    }
  }
}

/** Refreshes the tracks of already-imported Yandex playlists at startup. If the
 *  sign-in happened but the first sync never landed, pulls the account in once;
 *  after that only existing playlists are refreshed, so deletions stick. */
async function refreshYandexPlaylists(): Promise<void> {
  const { yaCookies, yaSynced } = useSettings.getState();
  if (!yaCookies) return;
  const existing = useLibrary.getState().yandexPlaylists;
  if (existing.length === 0 && !yaSynced) {
    try {
      await syncYandexPlaylists(yaCookies);
    } catch {
      // Yandex unreachable: retry on the next launch.
    }
    return;
  }
  let refreshed = false;
  for (const pl of existing) {
    try {
      const fresh = await resolveYandexPlaylist(pl.url, yaCookies);
      useLibrary.getState().addYandexPlaylist(fresh);
      refreshed = true;
    } catch {
      // Yandex unreachable: keep what we have and try again next launch.
    }
  }
  if (refreshed) useSettings.getState().set({ yaSynced: true });
}

/** Refreshes the tracks of already-imported YouTube playlists at startup. If the
 *  sign-in happened but the first sync never landed, pulls the account in once;
 *  after that only existing playlists are refreshed, so deletions stick. */
async function refreshYoutubePlaylists(): Promise<void> {
  const { ytCookies, ytSynced } = useSettings.getState();
  if (!ytCookies) return;
  const existing = useLibrary.getState().youtubePlaylists;
  if (existing.length === 0 && !ytSynced) {
    try {
      await syncYoutubePlaylists(ytCookies);
    } catch {
      // YouTube unreachable: retry on the next launch.
    }
    return;
  }
  let refreshed = false;
  for (const pl of existing) {
    try {
      const fresh = await resolveYoutubePlaylist(`https://www.youtube.com/playlist?list=${pl.id}`);
      useLibrary.getState().addYoutubePlaylist(fresh);
      refreshed = true;
    } catch {
      // YouTube unreachable: keep what we have and try again next launch.
    }
  }
  if (refreshed) useSettings.getState().set({ ytSynced: true });
}

/** Pulls in the signed-in VK account once, when the initial sync never landed.
 *  Already-imported playlists are refreshed separately by refreshVkCovers. */
async function refreshVkPlaylists(): Promise<void> {
  const { vkToken, vkUserAgent, vkSynced } = useSettings.getState();
  if (!vkToken.trim()) return;
  if (useLibrary.getState().vkPlaylists.length > 0 || vkSynced) return;
  try {
    await syncVkPlaylists(vkToken, vkUserAgent || undefined);
  } catch {
    // VK unreachable: retry on the next launch.
  }
}

/** Pulls in the signed-in Spotify account once, when the initial sync never landed. */
async function refreshSpotifyPlaylists(): Promise<void> {
  const { spotifyToken, spotifySynced } = useSettings.getState();
  if (!spotifyToken.trim()) return;
  if (useLibrary.getState().spotifyPlaylists.length > 0 || spotifySynced) return;
  try {
    await syncSpotifyPlaylists(spotifyToken);
  } catch {
    // Spotify unreachable: retry on the next launch.
  }
}

/** Pulls in the signed-in SoundCloud account once, when the initial sync never landed. */
async function refreshSoundcloudPlaylists(): Promise<void> {
  const { soundcloudToken, soundcloudSynced } = useSettings.getState();
  if (!soundcloudToken.trim()) return;
  if (useLibrary.getState().soundcloudPlaylists.length > 0 || soundcloudSynced) return;
  try {
    await syncSoundcloudPlaylists(soundcloudToken);
  } catch {
    // SoundCloud unreachable: retry on the next launch.
  }
}

function CurrentView() {
  const view = useNav((s) => s.view);
  switch (view.name) {
    case "search":
      return <SearchView />;
    case "wave":
      return <WaveView />;
    case "collection":
      return <CollectionView />;
    case "playlist":
      return view.id ? <PlaylistView id={view.id} /> : <CollectionView />;
    case "settings":
      return <SettingsView />;
    case "cabinet":
      return <CabinetView />;
    case "people":
      return <PeopleView />;
    case "profile":
      return view.id ? <ProfileView username={view.id} /> : <PeopleView />;
    default:
      return <HomeView />;
  }
}

export default function App() {
  const view = useNav((s) => s.view);
  const toast = useToast((s) => s.message);
  const onboarded = useProfile((s) => s.onboarded);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    let alive = true;
    readPersisted()
      .then(async (saved) => {
        useLibrary.getState().hydrate({
          liked: saved.liked,
          recentTracks: saved.recentTracks,
          userPlaylists: saved.userPlaylists,
          youtubePlaylists: saved.youtubePlaylists,
          vkPlaylists: saved.vkPlaylists,
          yandexPlaylists: saved.yandexPlaylists,
          spotifyPlaylists: saved.spotifyPlaylists,
          soundcloudPlaylists: saved.soundcloudPlaylists,
          playlistTitles: saved.playlistTitles,
          publicPlaylists: saved.publicPlaylists,
        });
        // Возвращаем метаданные любимых треков: у треков из поиска и «Моей волны»
        // нет своего плейлиста, поэтому без снимка они пропадали из «Любимых».
        registerCached(saved.likedTracks ?? []);
        useProfile.getState().hydrate(saved.profile);
        hydrateWaveSeen(saved.waveSeen);
        usePlayer.getState().hydrate({
          volume: saved.volume ?? 0.8,
          muted: saved.muted ?? false,
          repeat: saved.repeat ?? "off",
          shuffle: saved.shuffle ?? false,
        });
        useSettings.getState().hydrate(saved.settings ?? {});
        void refreshVkCovers(saved.vkPlaylists ?? []);
        void refreshYandexPlaylists();
        void refreshYoutubePlaylists();
        void refreshVkPlaylists();
        void refreshSpotifyPlaylists();
        void refreshSoundcloudPlaylists();

        // A cleared install (or a fresh machine) can still have a live account
        // session. Restore that profile instead of asking a registered person
        // to sign up again. The timeout keeps a slow network from holding the
        // whole app on the boot screen.
        if (socialReady && !useProfile.getState().onboarded) {
          let timer: number | undefined;
          const remote = await Promise.race([
            getMyProfile().catch(() => null),
            new Promise<null>((resolve) => {
              timer = window.setTimeout(() => resolve(null), 2400);
            }),
          ]);
          window.clearTimeout(timer);
          if (alive && remote) {
            useProfile.setState({
              name: remote.displayName || remote.username,
              username: remote.username,
              hue: remote.hue,
              avatar: remote.avatarUrl ?? "",
              bio: remote.bio,
              onboarded: true,
            });
          }
        }
      })
      .finally(() => {
        if (alive) setHydrated(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const save = () => {
      const lib = useLibrary.getState();
      const pl = usePlayer.getState();
      const st = useSettings.getState();
      const pr = useProfile.getState();
      writePersisted({
        liked: lib.liked,
        likedTracks: snapshotEntries(lib.liked),
        recentTracks: lib.recentTracks,
        userPlaylists: lib.userPlaylists,
        youtubePlaylists: lib.youtubePlaylists,
        vkPlaylists: lib.vkPlaylists,
        yandexPlaylists: lib.yandexPlaylists,
        spotifyPlaylists: lib.spotifyPlaylists,
        soundcloudPlaylists: lib.soundcloudPlaylists,
        playlistTitles: lib.playlistTitles,
        publicPlaylists: lib.publicPlaylists,
        profile: { name: pr.name, hue: pr.hue, avatar: pr.avatar, username: pr.username, bio: pr.bio, onboarded: pr.onboarded },
        waveSeen: getWaveSeen(),
        volume: pl.volume,
        muted: pl.muted,
        repeat: pl.repeat,
        shuffle: pl.shuffle,
        settings: {
          theme: st.theme,
          accent: st.accent,
          density: st.density,
          radius: st.radius,
          background: st.background,
          visualizer: st.visualizer,
          snow: st.snow,
          speed: st.speed,
          smooth: st.smooth,
          eqEnabled: st.eqEnabled,
          eqPreset: st.eqPreset,
          eqGains: st.eqGains,
          reduceMotion: st.reduceMotion,
          discordRpc: st.discordRpc,
          waveDiversity: st.waveDiversity,
          ytCookies: st.ytCookies,
          yaCookies: st.yaCookies,
          yaSynced: st.yaSynced,
          ytSynced: st.ytSynced,
          vkSynced: st.vkSynced,
          cacheLimitMb: st.cacheLimitMb,
          vkToken: st.vkToken,
          vkUserAgent: st.vkUserAgent,
          spotifyToken: st.spotifyToken,
          spotifySynced: st.spotifySynced,
          soundcloudToken: st.soundcloudToken,
          soundcloudSynced: st.soundcloudSynced,
        },
      });
    };
    const unsubLibrary = useLibrary.subscribe(() => save());
    // Position updates fire ~10×/s; persist only on real changes so the
    // debounced write actually lands instead of being reset forever.
    const unsubPlayer = usePlayer.subscribe((state, prev) => {
      if (
        state.volume !== prev.volume ||
        state.muted !== prev.muted ||
        state.repeat !== prev.repeat ||
        state.shuffle !== prev.shuffle ||
        state.queue !== prev.queue
      ) {
        save();
      }
    });
    const unsubSettings = useSettings.subscribe(() => save());
    const unsubProfile = useProfile.subscribe(() => save());
    return () => {
      unsubLibrary();
      unsubPlayer();
      unsubSettings();
      unsubProfile();
    };
  }, []);

  useEffect(() => {
    // Keep the track registry in sync with real content, rebuilding each source
    // only when its list actually changes (not on every library edit).
    let local = useLibrary.getState().importedTracks;
    let yt = useLibrary.getState().youtubePlaylists;
    let vk = useLibrary.getState().vkPlaylists;
    let ya = useLibrary.getState().yandexPlaylists;
    let sp = useLibrary.getState().spotifyPlaylists;
    let sc = useLibrary.getState().soundcloudPlaylists;
    registerLocal(local);
    registerYoutube(yt);
    registerVk(vk);
    registerYandex(ya);
    registerSpotify(sp);
    registerSoundCloud(sc);
    return useLibrary.subscribe((state) => {
      if (state.importedTracks !== local) {
        local = state.importedTracks;
        registerLocal(local);
      }
      if (state.youtubePlaylists !== yt) {
        yt = state.youtubePlaylists;
        registerYoutube(yt);
      }
      if (state.vkPlaylists !== vk) {
        vk = state.vkPlaylists;
        registerVk(vk);
      }
      if (state.yandexPlaylists !== ya) {
        ya = state.yandexPlaylists;
        registerYandex(ya);
      }
      if (state.spotifyPlaylists !== sp) {
        sp = state.spotifyPlaylists;
        registerSpotify(sp);
      }
      if (state.soundcloudPlaylists !== sc) {
        sc = state.soundcloudPlaylists;
        registerSoundCloud(sc);
      }
    });
  }, []);

  useEffect(() => startDiscordPresence(), []);

  // Держим опубликованные плейлисты свежими: когда их содержимое меняется,
  // перепубликовываем весь набор (но только если есть хоть один открытый
  // плейлист — иначе не трогаем сервер зря).
  useEffect(() => {
    if (!socialReady) return;
    let timer: number | undefined;
    const unsub = useLibrary.subscribe((state, prev) => {
      if (!Object.keys(state.publicPlaylists).length) return;
      // Реагируем только на изменение самих плейлистов, а не на каждый трек.
      const changed =
        state.publicPlaylists !== prev.publicPlaylists ||
        state.liked !== prev.liked ||
        state.userPlaylists !== prev.userPlaylists ||
        state.youtubePlaylists !== prev.youtubePlaylists ||
        state.vkPlaylists !== prev.vkPlaylists ||
        state.yandexPlaylists !== prev.yandexPlaylists ||
        state.spotifyPlaylists !== prev.spotifyPlaylists ||
        state.soundcloudPlaylists !== prev.soundcloudPlaylists;
      if (!changed) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        void syncPublicPlaylists().catch(() => {});
      }, 1500);
    });
    return () => {
      unsub();
      window.clearTimeout(timer);
    };
  }, []);

  // Endless wave: keep a deep buffer ahead of the playhead. Yandex's rotor only
  // returns fresh tracks after the current batch is reported as played, so each
  // refill stacks several batches at once. Already-played tracks are excluded
  // upstream, so a refill can legitimately come back empty; back off then
  // instead of hammering the station.
  useEffect(() => {
    const BUFFER = 18;
    let stopped = false;
    let inflight = false;
    let timer: number | undefined;
    let dryStreak = 0;
    const ensure = async () => {
      if (stopped || inflight) return;
      const state = usePlayer.getState();
      if (state.contextLabel !== "Моя волна") return;
      if (state.queue.length - state.index > BUFFER) return;
      inflight = true;
      let added = 0;
      try {
        const ids = await fetchYandexWave(undefined, 4);
        if (!stopped && ids?.length) {
          usePlayer.getState().appendToQueue(ids);
          added = ids.length;
        }
        dryStreak = added < 2 ? dryStreak + 1 : 0;
      } finally {
        inflight = false;
        if (!stopped) timer = window.setTimeout(() => void ensure(), dryStreak >= 2 ? 4000 : 600);
      }
    };
    const unsub = usePlayer.subscribe(() => void ensure());
    return () => {
      stopped = true;
      unsub();
      window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    let last = "";
    return usePlayer.subscribe((state) => {
      const id = state.queue[state.index];
      if (!id || id === last) return;
      last = id;
      useLibrary.getState().pushRecentTrack(id);
    });
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "BUTTON") return;
      const p = usePlayer.getState();
      if (e.code === "Space") {
        e.preventDefault();
        p.toggle();
      } else if (e.key === "ArrowRight") {
        if (e.shiftKey) p.next(false);
        else p.seek(Math.min(p.duration || 0, p.position + 5));
      } else if (e.key === "ArrowLeft") {
        if (e.shiftKey) p.prev();
        else p.seek(Math.max(0, p.position - 5));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        p.setVolume(Math.min(1, p.volume + 0.05));
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        p.setVolume(Math.max(0, p.volume - 0.05));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!hydrated) {
    return <div className="app app--boot" aria-hidden />;
  }

  if (!onboarded) {
    return (
      <>
        <OnboardingView />
        {toast && <div className="toast">{toast}</div>}
      </>
    );
  }

  return (
    <>
      <div className="app">
        <TopBar />
        <div className="body">
          <Sidebar />
          <div className="workspace">
            <div
              key={view.name === "now" ? "now" : `${view.name}:${view.id ?? ""}`}
              className="view__swap"
            >
              {view.name === "now" ? (
                <NowPlayingView />
              ) : (
                <main className={`view${view.name === "wave" ? " view--wave" : ""}`}>
                  <CurrentView />
                </main>
              )}
            </div>
          </div>
        </div>
        <PlayerBar />
      </div>
      <Snow />
      <ContextMenu />
      {toast && <div className="toast">{toast}</div>}
    </>
  );
}