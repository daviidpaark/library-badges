// ==UserScript==
// @name         Library Badges
// @namespace    https://github.com/daviidpaark/library-badges
// @version      0.2.8
// @description  Shows whether albums on RateYourMusic, MusicBrainz, Bandcamp, Album of the Year, Discogs, Spotify, TIDAL, Deezer, Last.fm, The Fork and The Drop, films on Letterboxd and videos on YouTube are in your Navidrome, Plex, Jellyfin, Spotify, Tidal, Apple Music or Deezer library, with links to download or add what you are missing.
// @author       daviidpaark
// @match        https://rateyourmusic.com/*
// @match        https://letterboxd.com/*
// @match        https://bandcamp.com/*
// @match        https://*.bandcamp.com/*
// @match        https://www.discogs.com/*
// @match        https://www.albumoftheyear.org/*
// @match        https://musicbrainz.org/*
// @match        https://the-fork.vercel.app/*
// @match        https://the-drop-reviews.vercel.app/*
// @match        https://www.youtube.com/*
// @match        https://open.spotify.com/*
// @match        https://tidal.com/*
// @match        https://listen.tidal.com/*
// @match        https://www.deezer.com/*
// @match        https://www.last.fm/*
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @connect      *
// @run-at       document-idle
// @noframes
// @updateURL    https://raw.githubusercontent.com/daviidpaark/library-badges/main/library-badges.user.js
// @downloadURL  https://raw.githubusercontent.com/daviidpaark/library-badges/main/library-badges.user.js
// ==/UserScript==

(function () {
  "use strict";

  const VERSION = "0.2.8";
  const INDEX_TTL = 6 * 60 * 60 * 1000;
  const INDEX_PAGE = 1000;
  const INDEX_VERSION = 21;
  const FRESHNESS_CHECK = 15 * 60 * 1000;

  // The same file runs as a Spicetify extension inside Spotify's desktop app, where there's no userscript manager:
  // requests go through fetch (so each server has to allow Spotify's origin), saved values live in IndexedDB (the
  // library index is too big for localStorage) and the commands in a Library Badges submenu of the profile menu.
  const IN_SPOTIFY = typeof GM_xmlhttpRequest !== "function" && typeof Spicetify !== "undefined";
  // Inside TIDAL's desktop app a TidaLuna plugin loads this file and provides the same functions, plus notify, copy,
  // paste and albumInfo, which reads an album TIDAL has already loaded (its artist page cards name no artist).
  const HOST = (typeof GM_xmlhttpRequest !== "function" && globalThis.libraryBadgesHost) || null;
  const gm = HOST || (IN_SPOTIFY ? spicetifyApi() : { request: GM_xmlhttpRequest, get: GM_getValue, set: GM_setValue, menu: GM_registerMenuCommand, ready: () => Promise.resolve() });

  // Spotify's app keeps its address at /index.html and tracks pages in its own history.
  function currentPath() {
    return (IN_SPOTIFY && Spicetify.Platform?.History?.location?.pathname) || location.pathname;
  }

  function currentHref() {
    return IN_SPOTIFY ? `${currentPath()}${Spicetify.Platform?.History?.location?.search || ""}` : location.href;
  }

  function spicetifyApi() {
    const values = new Map();
    const commands = [];
    let db = null;
    let menuTimer = null;
    const openDb = () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open("library-badges", 1);
        open.onupgradeneeded = () => open.result.createObjectStore("values");
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
    const loadValues = () =>
      new Promise((resolve) => {
        const cursor = db.transaction("values").objectStore("values").openCursor();
        cursor.onsuccess = () => {
          if (!cursor.result) return resolve();
          values.set(cursor.result.key, cursor.result.value);
          cursor.result.continue();
        };
        cursor.onerror = () => resolve();
      });
    const registerMenu = () => {
      const items = commands.map(([name, run]) => new Spicetify.Menu.Item(name, false, run));
      new Spicetify.Menu.SubMenu("Library Badges", items).register();
    };
    return {
      // A server that doesn't allow Spotify's origin is asked again through Spotify's own request bridge, which reports
      // a failed request as { code, error, message } instead of throwing. Plain http addresses can't be reached either way.
      request({ url, headers = {}, timeout = 20000, onload, onerror, ontimeout }) {
        fetch(url, { headers, signal: AbortSignal.timeout(timeout) })
          .then(async (res) => onload({ status: res.status, responseText: await res.text() }))
          .catch((error) => {
            if (error.name === "TimeoutError") return ontimeout();
            if (url.startsWith("http:")) return onerror(`Spotify's app only reaches https addresses, not ${new URL(url).host}`);
            Promise.resolve().then(() => Spicetify.CosmosAsync.get(url, null, headers)).then((body) => {
              const failed = body && typeof body === "object" && typeof body.code === "number" && "error" in body && "message" in body;
              if (!failed) return onload({ status: 200, responseText: typeof body === "string" ? body : JSON.stringify(body) });
              if (body.code === 404) return onload({ status: 404, responseText: "" });
              onerror();
            }, () => onerror());
          });
      },
      get: (key, fallback) => (values.has(key) ? values.get(key) : fallback),
      set(key, value) {
        values.set(key, value);
        return new Promise((resolve) => {
          try {
            const tx = db.transaction("values", "readwrite");
            tx.objectStore("values").put(value, key);
            tx.oncomplete = tx.onerror = tx.onabort = () => resolve();
          } catch (error) {
            console.warn(`[Library Badges] Saving ${key} failed: ${error.message}`);
            resolve();
          }
        });
      },
      menu(name, run) {
        commands.push([name, run]);
        clearTimeout(menuTimer);
        menuTimer = setTimeout(registerMenu, 0);
      },
      async ready() {
        while (!Spicetify.Menu || !Spicetify.CosmosAsync || !document.body) await new Promise((resolve) => setTimeout(resolve, 100));
        db = await openDb().catch(() => null);
        if (db) await loadValues();
      },
    };
  }

  // YouTube only accepts HTML strings through a Trusted Types policy.
  const htmlPolicy = (() => {
    try {
      return window.trustedTypes?.createPolicy("library-badges", { createHTML: (text) => text }) || null;
    } catch {
      return null;
    }
  })();

  function setHtml(element, text) {
    element.innerHTML = htmlPolicy ? htmlPolicy.createHTML(text) : text;
  }

  const SETTINGS_FORM = [
    {
      code: "n",
      name: "Navidrome",
      hint: "Your Navidrome login. Used for music.",
      fields: [
        ["navidromeUrl", "Server URL", "url", "https://navidrome.example.com"],
        ["navidromeUser", "Username", "text"],
        ["navidromePassword", "Password", "password"],
        ["navidromePlayer", "Open albums in", "select", [["navidrome", "Navidrome web"], ["feishin", "Feishin web"]]],
        ["feishinUrl", "Feishin URL", "url", "https://feishin.example.com"],
      ],
    },
    {
      code: "p",
      name: "Plex",
      hint: "The server's own address, not app.plex.tv. Used for music, films and YouTube videos.",
      fields: [
        ["plexUrl", "Server URL", "url", "https://plex.example.com:32400"],
        ["plexToken", "Token", "password"],
      ],
    },
    {
      code: "j",
      name: "Jellyfin",
      hint: "Create a key in Dashboard → API Keys. Used for music, films and YouTube videos.",
      fields: [
        ["jellyfinUrl", "Server URL", "url", "https://jellyfin.example.com"],
        ["jellyfinApiKey", "API key", "password"],
        ["jellyfinUser", "Watched state of (optional)", "text", "Username, or empty for the first administrator"],
      ],
    },
    {
      code: "s",
      name: "Spotify",
      hint: "The read-only address of Streaming Library for Spotify. Shows albums saved and artists followed in Spotify.",
      fields: [["spicetifyLibraryUrl", "Spotify Library URL", "url", "https://spotify.example.com"]],
    },
    {
      code: "w",
      name: "Tidal",
      hint: "The read-only address of Streaming Library for Tidal (PROVIDER=tidal). Shows albums saved and artists followed in Tidal.",
      fields: [["tidalLibraryUrl", "Tidal Library URL", "url", "https://tidal.example.com"]],
    },
    {
      code: "a",
      name: "Apple Music",
      hint: "The read-only address of Streaming Library for Apple Music (PROVIDER=apple). Shows albums saved and artists favorited in Apple Music.",
      fields: [
        ["appleLibraryUrl", "Apple Music Library URL", "url", "https://apple.example.com"],
        ["appleStorefront", "Storefront", "text", "us"],
      ],
    },
    {
      code: "z",
      name: "Deezer",
      hint: "The read-only address of Streaming Library for Deezer (PROVIDER=deezer). Shows albums saved and artists favorited in Deezer.",
      fields: [["deezerLibraryUrl", "Deezer Library URL", "url", "https://deezer.example.com"]],
    },
    {
      code: "r",
      name: "Radarr",
      hint: "Film pages and films you don't have link to Radarr's movie or add page. The API key adds whether it's monitored or downloading.",
      fields: [
        ["radarrUrl", "URL", "url", "http://radarr.example.com:7878"],
        ["radarrApiKey", "API key (optional)", "password"],
      ],
    },
    {
      code: "o",
      name: "Sonarr",
      hint: "Shows link to Sonarr's series or add page. The API key adds how many episodes you have and whether any are missing.",
      fields: [
        ["sonarrUrl", "URL", "url", "http://sonarr.example.com:8989"],
        ["sonarrApiKey", "API key (optional)", "password"],
      ],
    },
    {
      code: "d",
      name: "Deemix",
      hint: "Album pages link to the album in Deemix, ready to download. Lists link albums missing from Navidrome.",
      fields: [["deemixUrl", "URL", "url", "http://deemix.example.com:6595"]],
    },
    {
      code: "t",
      name: "Tidarr",
      hint: "Album pages link to the album in Tidarr, ready to download. Lists link albums missing from Navidrome.",
      fields: [["tidarrUrl", "URL", "url", "http://tidarr.example.com:8484"]],
    },
    {
      code: "k",
      name: "slskd",
      hint: "Album pages link to slskd's search page. Lists link albums missing from Navidrome.",
      fields: [["slskdUrl", "URL", "url", "http://slskd.example.com:5030"]],
    },
    {
      code: "c",
      name: "Bandcamp",
      hint: "Album pages link to a Bandcamp search, where you can buy the album. Lists link albums missing from Navidrome.",
      fields: [["bandcampSearch", "Bandcamp search link", "select", [["off", "Off"], ["on", "On"]]]],
    },
    {
      code: "f",
      name: "Last.fm",
      hint: "Album and artist pages link to the album or artist on Last.fm.",
      fields: [["lastfmLink", "Last.fm link", "select", [["", "On"], ["off", "Off"]]]],
    },
    {
      code: "l",
      name: "Letterboxd",
      hint: "Your Letterboxd username. Film badges note films you've watched in Plex or Jellyfin but haven't logged.",
      fields: [["letterboxdUser", "Username", "text"]],
    },
    {
      code: "",
      name: "Display",
      hint: "What badges and list pages show. Missing items get a ↓ to download or add them, or the Radarr or Sonarr icon once they're there (with API keys set).",
      fields: [
        ["displayDetails", "Film details", "select", [["", "Show quality, size, languages and watched"], ["off", "Hide"]]],
        ["displayListIcons", "Icons on lists", "select", [["", "Show"], ["off", "Hide"]]],
        ["displayGet", "↓ on missing items", "select", [["", "Show"], ["off", "Hide"]]],
        ["musicDownloader", "Albums download with", "select", [["", "Deemix"], ["t", "Tidarr"], ["k", "slskd"], ["c", "Bandcamp"]]],
        ["displayCounter", "Page counter", "select", [["", "Show"], ["off", "Hide"]]],
        ["displayDim", "Covers you have", "select", [["", "Normal"], ["on", "Dimmed (hover to see)"]]],
      ],
    },
  ];
  const URL_KEYS = ["navidromeUrl", "feishinUrl", "plexUrl", "jellyfinUrl", "spicetifyLibraryUrl", "tidalLibraryUrl", "appleLibraryUrl", "deezerLibraryUrl", "radarrUrl", "sonarrUrl", "deemixUrl", "tidarrUrl", "slskdUrl"];
  const SETTING_KEYS = SETTINGS_FORM.flatMap((group) => group.fields.map(([key]) => key));

  // Navidrome, Plex, Tidarr and slskd: selfh.st/icons (CC BY 4.0). Jellyfin, Spotify, Radarr, Sonarr, Letterboxd, Bandcamp and Deezer
  // (for Deemix and Deezer), Last.fm, TIDAL and Apple Music: Simple Icons (CC0).
  const ICONS = {
    o: { color: "#2596BE", viewBox: "0 0 24 24", path: "M21.212 4.282c1.851 2.204 2.777 4.776 2.777 7.718 0 2.848-.867 5.344-2.602 7.489a934.355 934.355 0 0 1-2.101-2.095c-1.477-1.477-1.792-3.293-1.792-5.278 0-2.224.127-3.486 1.577-4.935l2.478-2.478a13.209 13.209 0 0 0-.337-.421Zm-17.7 16.193C1.708 18.678.6 16.59.188 14.213A11.84 11.84 0 0 1 .011 12c0-.28.006-.548.017-.802 0-.026.007-.052.022-.078.153-2.601 1.076-4.889 2.767-6.865-.108.127-.214.256-.316.387 0 0 1.351 1.346 2.329 2.323 1.408 1.409 1.726 3.215 1.726 5.151 0 1.985-.249 3.762-1.781 5.295-1.035 1.035-2.119 2.124-2.119 2.124.112.136.229.271.349.404.029-.027 1.297-1.348 2.123-2.175 1.638-1.637 1.928-3.528 1.928-5.648 0-2.072-.365-3.997-1.873-5.504a620.045 620.045 0 0 0-2.366-2.357c.168-.196.342-.388.523-.576l3.117 3.106-.194.195 1.903 1.898.547-.549L6.81 6.432l-.196.196L3.495 3.52c.01-.009.436-.416.643-.597.009.011 2.28 2.283 2.28 2.283 1.538 1.537 3.5 1.955 5.621 1.955 2.18 0 4.134-.442 5.731-2.038.907-.908 2.153-2.149 2.162-2.16.17.151.491.461.56.528l.013.013-3.111 3.028-.001.002-.197-.194-1.876 1.903.552.543 1.875-1.903-.197-.194 3.109-3.026c.193.203.377.41.553.619-.03.025-2.495 2.546-2.495 2.546-1.556 1.556-1.723 2.9-1.723 5.288 0 2.121.361 4.054 1.939 5.632a576.91 576.91 0 0 0 2.133 2.124c-.183.208-.599.645-.613.66l-3.066-3.174.195-.196-1.995-1.986-.546.549 1.995 1.986.195-.196 3.065 3.172c-.021.019-.385.362-.552.506-.01-.013-1.974-1.978-1.974-1.978-1.842-1.842-3.299-2.039-5.731-2.039-2.338 0-3.92.239-5.632 1.95-.944.944-2.078 2.085-2.089 2.099-.275-.23-.649-.594-.649-.594l3.019-3.024.199.192 1.854-1.925-.558-.538-1.854 1.926.199.191-3.016 3.022ZM12 8.672A3.33 3.33 0 0 0 8.672 12 3.33 3.33 0 0 0 12 15.328 3.33 3.33 0 0 0 15.328 12 3.33 3.33 0 0 0 12 8.672ZM4.52 2.6C6.665.867 9.162 0 12.011 0c2.88 0 5.394.88 7.541 2.639 0 0-1.215 1.209-2.136 2.13-1.496 1.496-3.334 1.892-5.377 1.892-1.985 0-3.829-.37-5.267-1.809L4.52 2.6Zm14.837 18.909a9.507 9.507 0 0 1-.342.256C16.994 23.255 14.659 24 12.011 24c-2.652 0-4.983-.745-6.993-2.235-.104-.074-.208-.15-.31-.227 0 0 1.096-1.101 2.053-2.058 1.602-1.602 3.09-1.804 5.278-1.804 2.28 0 3.651.166 5.377 1.892l1.941 1.941Z" },
    c: { color: "#629AA9", viewBox: "0 0 24 24", path: "M0 18.75l7.437-13.5H24l-7.438 13.5H0z" },
    f: { color: "#D51007", viewBox: "0 0 24 24", path: "M10.584 17.21l-.88-2.392s-1.43 1.594-3.573 1.594c-1.897 0-3.244-1.649-3.244-4.288 0-3.382 1.704-4.591 3.381-4.591 2.42 0 3.189 1.567 3.849 3.574l.88 2.749c.88 2.666 2.529 4.81 7.285 4.81 3.409 0 5.718-1.044 5.718-3.793 0-2.227-1.265-3.381-3.63-3.931l-1.758-.385c-1.21-.275-1.567-.77-1.567-1.595 0-.934.742-1.484 1.952-1.484 1.32 0 2.034.495 2.144 1.677l2.749-.33c-.22-2.474-1.924-3.492-4.729-3.492-2.474 0-4.893.935-4.893 3.932 0 1.87.907 3.051 3.189 3.601l1.87.44c1.402.33 1.869.907 1.869 1.704 0 1.017-.99 1.43-2.86 1.43-2.776 0-3.93-1.457-4.59-3.464l-.907-2.75c-1.155-3.573-2.997-4.893-6.653-4.893C2.144 5.333 0 7.89 0 12.233c0 4.18 2.144 6.434 5.993 6.434 3.106 0 4.591-1.457 4.591-1.457z" },
    l: { color: "#00E054", viewBox: "0 0 24 24", path: "M8.224 14.352a4.447 4.447 0 0 1-3.775 2.092C1.992 16.444 0 14.454 0 12s1.992-4.444 4.45-4.444c1.592 0 2.988.836 3.774 2.092-.427.682-.673 1.488-.673 2.352s.246 1.67.673 2.352zM15.101 12c0-.864.247-1.67.674-2.352-.786-1.256-2.183-2.092-3.775-2.092s-2.989.836-3.775 2.092c.427.682.674 1.488.674 2.352s-.247 1.67-.674 2.352c.786 1.256 2.183 2.092 3.775 2.092s2.989-.836 3.775-2.092A4.42 4.42 0 0 1 15.1 12zm4.45-4.444a4.447 4.447 0 0 0-3.775 2.092c.427.682.673 1.488.673 2.352s-.246 1.67-.673 2.352a4.447 4.447 0 0 0 3.775 2.092C22.008 16.444 24 14.454 24 12s-1.992-4.444-4.45-4.444z" },
    n: { color: "#0084ff", viewBox: "0 0 512 512", path: "M256 0C114.8 0 0 114.8 0 256s114.8 256 256 256 256-114.8 256-256S397.2 0 256 0m0 491.3C126.3 491.3 20.7 385.7 20.7 256S126.3 20.7 256 20.7 491.3 126.3 491.3 256 385.7 491.3 256 491.3m0-137.9c-53.7 0-97.4-43.7-97.4-97.4s43.7-97.4 97.4-97.4 97.4 43.7 97.4 97.4-43.7 97.4-97.4 97.4m0-174.8c-42.7 0-77.4 34.7-77.4 77.4s34.7 77.4 77.4 77.4 77.4-34.7 77.4-77.4-34.7-77.4-77.4-77.4m0 235c-5.5 0-10-4.5-10-10s4.5-10 10-10c75.9 0 137.6-61.7 137.6-137.6 0-5.5 4.5-10 10-10s10 4.5 10 10c0 86.9-70.7 157.6-157.6 157.6M108.4 266c-5.5 0-10-4.5-10-10 0-86.9 70.7-157.6 157.6-157.6 5.5 0 10 4.5 10 10s-4.5 10-10 10c-75.9 0-137.6 61.7-137.6 137.6 0 5.5-4.5 10-10 10M256 459.8c-5.5 0-10-4.5-10-10s4.5-10 10-10c85.4 0 160.9-60.3 179.5-143.4 1.2-5.4 6.6-8.8 11.9-7.6 5.4 1.2 8.8 6.6 7.6 11.9-10 44.5-35.1 84.8-70.7 113.7-36.1 29.3-81.7 45.4-128.3 45.4m193.6-186.4h-.8c-5.5-.5-9.6-5.3-9.1-10.8.2-2 .2-4.3.2-6.6 0-5.5 4.5-10 10-10s10 4.5 10 10c0 2.5 0 5.4-.2 8.2-.5 5.3-4.9 9.2-10.1 9.2M62.2 266c-5.5 0-10-4.5-10-10 0-2.4 0-4.9.2-7.5.5-5.5 5.4-9.5 10.9-9.1 5.5.5 9.6 5.4 9.1 10.9-.2 1.7-.2 3.7-.2 5.7 0 5.5-4.5 10-10 10m3.8-38.6c-.7 0-1.3-.1-2-.2-5.4-1.1-8.9-6.4-7.8-11.8C75.4 120.8 159.5 52.2 256 52.2c5.5 0 10 4.5 10 10s-4.5 10-10 10c-87.1 0-162.9 61.9-180.2 147.2-1 4.7-5.2 8-9.8 8M256 284c-15.4 0-28-12.6-28-28s12.6-28 28-28 28 12.6 28 28-12.6 28-28 28m0-36c-4.4 0-8 3.6-8 8s3.6 8 8 8 8-3.6 8-8-3.6-8-8-8" },
    p: { color: "#e5a00d", viewBox: "0 0 512 512", path: "M256 70H148l108 186-108 186h108l108-186z" },
    j: { color: "#00A4DC", viewBox: "0 0 24 24", path: "M12 .002C8.826.002-1.398 18.537.16 21.666c1.56 3.129 22.14 3.094 23.682 0C25.384 18.573 15.177 0 12 0zm7.76 18.949c-1.008 2.028-14.493 2.05-15.514 0C3.224 16.9 9.92 4.755 12.003 4.755c2.081 0 8.77 12.166 7.759 14.196zM12 9.198c-1.054 0-4.446 6.15-3.93 7.189.518 1.04 7.348 1.027 7.86 0 .511-1.027-2.874-7.19-3.93-7.19z" },
    w: { color: "#FFFFFF", viewBox: "0 0 24 24", path: "M12.012 3.992L8.008 7.996 4.004 3.992 0 7.996 4.004 12l4.004-4.004L12.012 12l-4.004 4.004 4.004 4.004 4.004-4.004L12.012 12l4.004-4.004-4.004-4.004zM16.042 7.996l3.979-3.979L24 7.996l-3.979 3.979z" },
    a: { color: "#FA233B", viewBox: "0 0 24 24", path: "M23.994 6.124a9.23 9.23 0 00-.24-2.19c-.317-1.31-1.062-2.31-2.18-3.043a5.022 5.022 0 00-1.877-.726 10.496 10.496 0 00-1.564-.15c-.04-.003-.083-.01-.124-.013H5.986c-.152.01-.303.017-.455.026-.747.043-1.49.123-2.193.4-1.336.53-2.3 1.452-2.865 2.78-.192.448-.292.925-.363 1.408-.056.392-.088.785-.1 1.18 0 .032-.007.062-.01.093v12.223c.01.14.017.283.027.424.05.815.154 1.624.497 2.373.65 1.42 1.738 2.353 3.234 2.801.42.127.856.187 1.293.228.555.053 1.11.06 1.667.06h11.03a12.5 12.5 0 001.57-.1c.822-.106 1.596-.35 2.295-.81a5.046 5.046 0 001.88-2.207c.186-.42.293-.87.37-1.324.113-.675.138-1.358.137-2.04-.002-3.8 0-7.595-.003-11.393zm-6.423 3.99v5.712c0 .417-.058.827-.244 1.206-.29.59-.76.962-1.388 1.14-.35.1-.706.157-1.07.173-.95.045-1.773-.6-1.943-1.536a1.88 1.88 0 011.038-2.022c.323-.16.67-.25 1.018-.324.378-.082.758-.153 1.134-.24.274-.063.457-.23.51-.516a.904.904 0 00.02-.193c0-1.815 0-3.63-.002-5.443a.725.725 0 00-.026-.185c-.04-.15-.15-.243-.304-.234-.16.01-.318.035-.475.066-.76.15-1.52.303-2.28.456l-2.325.47-1.374.278c-.016.003-.032.01-.048.013-.277.077-.377.203-.39.49-.002.042 0 .086 0 .13-.002 2.602 0 5.204-.003 7.805 0 .42-.047.836-.215 1.227-.278.64-.77 1.04-1.434 1.233-.35.1-.71.16-1.075.172-.96.036-1.755-.6-1.92-1.544-.14-.812.23-1.685 1.154-2.075.357-.15.73-.232 1.108-.31.287-.06.575-.116.86-.177.383-.083.583-.323.6-.714v-.15c0-2.96 0-5.922.002-8.882 0-.123.013-.25.042-.37.07-.285.273-.448.546-.518.255-.066.515-.112.774-.165.733-.15 1.466-.296 2.2-.444l2.27-.46c.67-.134 1.34-.27 2.01-.403.22-.043.442-.088.663-.106.31-.025.523.17.554.482.008.073.012.148.012.223.002 1.91.002 3.822 0 5.732z" },
    s: { color: "#1ED760", viewBox: "0 0 24 24", path: "M12 0C5.4 0 0 5.4 0 12s5.4 12 12 12 12-5.4 12-12S18.66 0 12 0zm5.521 17.34c-.24.359-.66.48-1.021.24-2.82-1.74-6.36-2.101-10.561-1.141-.418.122-.779-.179-.899-.539-.12-.421.18-.78.54-.9 4.56-1.021 8.52-.6 11.64 1.32.42.18.479.659.301 1.02zm1.44-3.3c-.301.42-.841.6-1.262.3-3.239-1.98-8.159-2.58-11.939-1.38-.479.12-1.02-.12-1.14-.6-.12-.48.12-1.021.6-1.141C9.6 9.9 15 10.561 18.72 12.84c.361.181.54.78.241 1.2zm.12-3.36C15.24 8.4 8.82 8.16 5.16 9.301c-.6.179-1.2-.181-1.38-.721-.18-.601.18-1.2.72-1.381 4.26-1.26 11.28-1.02 15.721 1.621.539.3.719 1.02.419 1.56-.299.421-1.02.599-1.559.3z" },
    r: { color: "#FFCB3D", viewBox: "0 0 24 24", path: "M5.274 0C3.189.039 1.19 1.547 1.19 4.705l.184 14.518c0 1.47 1.103 2.205 2.573 2.021L3.764 3.786c0-1.654.919-1.838 2.022-1.103l14.7 8.27c1.103.734 1.655 1.47 1.838 2.756.92-1.654.552-4.043-1.286-5.33L7.991.846A4.559 4.559 0 0 0 5.274.001zm1.982 6.91-.184 10.107 9.004-5.146Zm13.598 6.064-15.068 8.82c-.92.552-2.022.736-3.124.368.918 1.47 3.307 2.389 5.145 1.47l12.68-7.35c1.102-.736 1.286-2.022.367-3.308z" },
    d: { color: "#A238FF", viewBox: "0 0 24 24", path: "M.693 10.024c.381 0 .693-1.256.693-2.807 0-1.55-.312-2.807-.693-2.807C.312 4.41 0 5.666 0 7.217s.312 2.808.693 2.808ZM21.038 1.56c-.364 0-.684.805-.91 2.096C19.765 1.446 19.184 0 18.526 0c-.78 0-1.464 2.036-1.784 5-.312-2.158-.788-3.536-1.325-3.536-.745 0-1.386 2.704-1.62 6.472-.442-1.932-1.083-3.145-1.793-3.145s-1.35 1.213-1.793 3.145c-.242-3.76-.874-6.463-1.628-6.463-.537 0-1.013 1.378-1.325 3.535C6.938 2.036 6.262 0 5.474 0c-.658 0-1.247 1.447-1.602 3.665-.217-1.291-.546-2.105-.91-2.105-.675 0-1.221 2.807-1.221 6.272 0 3.466.546 6.273 1.221 6.273.277 0 .537-.476.736-1.273.32 2.928.996 4.938 1.776 4.938.606 0 1.143-1.204 1.507-3.11.251 3.622.875 6.195 1.602 6.195.46 0 .875-1.023 1.187-2.677C10.142 21.6 11 24 12.004 24c1.005 0 1.863-2.4 2.235-5.822.312 1.654.727 2.677 1.186 2.677.728 0 1.352-2.573 1.603-6.195.364 1.906.9 3.11 1.507 3.11.78 0 1.455-2.01 1.775-4.938.208.797.46 1.273.737 1.273.675 0 1.22-2.807 1.22-6.273-.008-3.457-.553-6.272-1.23-6.272ZM23.307 10.024c.381 0 .693-1.256.693-2.807 0-1.55-.312-2.807-.693-2.807-.381 0-.693 1.256-.693 2.807s.312 2.808.693 2.808Z" },
    t: { color: "#90d8ff", viewBox: "0 0 512 512", path: "M245.3.1c-.2.1-4.2.4-9 .8-4.8.3-10.5.8-12.7 1.1-4 .5-24.4 4.2-27.7 5.1-36 9-67.8 24.4-97 47C89 61.7 85.5 64.9 73 77.5c-36.2 36.4-60.6 84.4-69.4 135.9C1.1 228.7.2 239.3.2 256.3c0 19.8 1 30.3 4.4 47.9C18.2 375.8 61.6 438 124 475.7c28.5 17.1 64.2 29.9 94.8 34 2.5.4 5.4.8 6.6 1 9.5 1.5 36.4 2 51.7 1 5-.4 9.4-.8 9.7-1s2.9-.5 5.8-.9c2.9-.3 10-1.6 15.8-2.7 14.1-3 12.8-2.6 22.8-5.8 74.6-23.4 134.3-78.5 162.9-150.4 8-20.1 12.6-37.9 16.2-62 2.3-15.5 2.3-47.2.1-64.1-6.5-49-24.2-90.4-55.2-129.5-8.5-10.7-26.4-28.7-36.5-36.8-4.1-3.2-8.3-6.6-9.2-7.4-4.6-3.8-23-15.5-32-20.3C346.9 14.3 314.4 4.4 278.9 1c-5.7-.6-33.2-1.3-33.6-.9m33.8 143.1c23.2 5.1 41.6 15.2 58.2 31.6 16.4 16.3 26.7 35.2 31.7 58.6 2.3 10.5 2.2 36.1-.1 46-3.6 15.8-9.4 29.2-18.2 42.3-7.6 11.2-24.4 27-35.5 33.3-12.6 7.1-23.5 11.3-35.7 13.9-23.4 4.7-47.5 2.5-68.4-6.7-14.8-6.5-25.2-13.5-36.4-24.8-19.1-19.1-29.7-40.8-33.3-68.2-.6-4.1-.7-20.5-.2-25 2.1-19.1 9-37.8 20-53.8 4.1-6.1 17.9-20.8 23.4-25.1 14.8-11.5 36.4-20.8 52.7-22.9 2.2-.3 4.1-.6 4.3-.9 1.2-1 31.2.3 37.5 1.7m-30.3 88.4c-6.7 2-12.3 6.9-16.2 14.1-2.5 4.7-2.4 16.7.4 22 8.3 15.5 29 18.8 41 6.4 15.9-16.4 4.2-43.6-18.6-43.2-2.3-.1-5.3.2-6.6.7" },
    k: { color: "#cbd5e1", viewBox: "0 0 512 512", path: "M484.8 60.8C459.2 45.2 424.8 37 385 37c-60.9 0-128 19.2-188.3 52.7l-.4-.2s-.1.3-.1.5c-18.3 10.1-35.9 21.4-52.6 34.1C45.8 198.5 18.4 286.9 41.5 334.2 16.2 377.3.6 422 0 475c48.6-92.7 77.8-167.8 236.3-294.2-45.2 9.7-123.5 55.7-176.2 125.6-5-40.9 27.3-106.8 99.3-161.5 9.1-6.9 18.6-13.4 28.2-19.5-7.5 23.5-5.1 17.7-20.8 50.6 23.2-21.9 38.5-35.4 61.3-73 29.7-14.6 60.6-25.5 91.2-32.1-5.1 16.8-14.7 45.2-27.8 67.8 0 0 33.1-7.1 60.5-5.5-14.9 16.5-28.4 34.4-42.1 52.7-18.7 25-38 50.9-62.8 74.9-3 2.9-5.9 5.5-8.7 8.3-38-3.7-63.2 10.6-86.7 35.7 18.6-8.7 43.5-15.8 59.1-11.5-28.8 23.3-74.1 54.2-111.4 51.7-7.1 10.8-7.5 11.1-15.3 24.1 60.5 15 136.5-46.4 181.1-89.9 26.2-25.5 46.2-52.1 65.5-77.9 39.7-53.2 74.1-99.1 150.3-116.5l31-7.1z" },
  };

  ICONS.z = ICONS.d;

  function isAlbum(v) {
    return !v.type || v.type === "album";
  }

  // ---------------------------------------------------------------------------
  // Settings
  // ---------------------------------------------------------------------------
  function normalizeSettings(raw) {
    const settings = {};
    for (const key of SETTING_KEYS) settings[key] = String(raw[key] ?? "").trim();
    for (const key of URL_KEYS) {
      settings[key] = settings[key].replace(/\/+$/, "");
    }
    return settings;
  }

  function getSettings() {
    return normalizeSettings(Object.fromEntries(SETTING_KEYS.map((key) => [key, gm.get(key, "")])));
  }

  const settingsStyle = () => `
    :host { all: initial; position: fixed; inset: 0; z-index: 2147483647; display: flex; align-items: center; justify-content: center;
      background: rgba(0, 0, 0, 0.6); color-scheme: dark; }
    :host > * { font: 14px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif; color: #e5e7eb; letter-spacing: normal; text-align: left; }
    * { box-sizing: border-box; }
    form { width: min(760px, calc(100vw - 32px)); min-height: min(440px, calc(100vh - 32px)); max-height: min(690px, calc(100vh - 32px)); display: flex; flex-direction: column; overflow: hidden;
      background: #151821; border: 1px solid #262b36; border-radius: 12px; box-shadow: 0 20px 60px rgba(0, 0, 0, 0.5); }
    [hidden] { display: none !important; }
    header, footer { flex: none; padding: 12px 20px; display: flex; align-items: center; gap: 10px; }
    header { border-bottom: 1px solid #262b36; }
    header h2 { margin: 0; font-size: 17px; color: #fff; flex: 1; }
    .main { flex: 1; min-height: 0; display: grid; grid-template-columns: 180px minmax(0, 1fr); }
    nav { overflow-y: auto; padding: 8px; border-right: 1px solid #262b36; }
    nav small { display: block; padding: 7px 10px 3px; color: #9ca3af; font-size: 12px; }
    nav button { display: flex; align-items: center; gap: 9px; width: 100%; min-height: 28px; padding: 3px 10px; border: none; background: none; text-align: left; }
    nav button[aria-current="true"] { background: #283040; color: #fff; }
    nav svg { width: 16px; height: 16px; flex: none; }
    .dot { width: 8px; height: 8px; flex: none; margin-left: auto; border-radius: 50%; background: #9ca3af; }
    .dot.off { background: none; box-shadow: inset 0 0 0 1px #4b5563; }
    .dot.ok { background: #10b981; }
    .dot.fail { background: #f87171; }
    .jump { display: none; margin: 10px 20px 0; width: auto; }
    .body { overflow-y: auto; padding: 16px 20px; }
    .title { display: flex; align-items: center; gap: 8px; margin-bottom: 4px; min-height: 32px; }
    .title svg { width: 18px; height: 18px; flex: none; }
    .title h3 { margin: 0; font-size: 16px; color: #fff; flex: 1; }
    .hint { margin: 0 0 12px; color: #9ca3af; font-size: 13px; }
    label { display: grid; grid-template-columns: 150px minmax(0, 1fr); align-items: center; gap: 10px; margin-top: 8px; color: #d1d5db; font-size: 13px; }
    input, select { width: 100%; padding: 7px 9px; border-radius: 6px; border: 1px solid #2f3542; background: #0c0d12; color: #fff; font: inherit; font-size: 13px; }
    button { padding: 7px 14px; border-radius: 6px; border: 1px solid #2f3542; background: #1f2430; color: #e5e7eb; font: inherit; font-size: 13px; cursor: pointer; }
    button:hover { background: #283040; }
    :is(button, input, select, a):focus-visible { outline: 2px solid #10b981; outline-offset: 1px; }
    nav button:focus-visible { outline-offset: -2px; }
    button.primary { background: #10b981; border-color: #10b981; color: #0c0d12; font-weight: 600; }
    button.primary:hover { background: #34d399; }
    button:disabled { opacity: 0.5; cursor: default; }
    button.x { padding: 4px 9px; border: none; background: none; color: #9ca3af; font-size: 15px; }
    .status { min-height: 18px; margin: 12px 0 0; font-size: 13px; color: #9ca3af; overflow-wrap: anywhere; }
    .status.ok { color: #10b981; }
    .status.fail { color: #f87171; }
    footer { border-top: 1px solid #262b36; }
    footer .note { flex: 1; color: #9ca3af; font-size: 12px; }
    footer .note.dirty { color: #fbbf24; }
    .buttons { display: flex; flex-wrap: wrap; gap: 8px; }
    .gap-tools { display: grid; grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr) auto; gap: 8px; margin-bottom: 8px; }
    .gap-list { list-style: none; margin: 0; padding: 0; font-size: 13px; }
    .gap-list li { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 6px 0; border-top: 1px solid #1f2430; }
    .gap-list li > span:first-child { min-width: 0; overflow-wrap: anywhere; }
    .more { margin-top: 10px; }
    @media (max-width: 600px) {
      .main { display: block; overflow-y: auto; }
      nav { display: none; }
      .jump { display: block; }
      .body { overflow: visible; }
      label, .gap-tools { grid-template-columns: minmax(0, 1fr); gap: 4px; }
      header, footer { padding: 10px 14px; }
      footer { flex-wrap: wrap; }
    }
    ${MARK_STYLE}
    .lbm.lbm { flex: none; margin: 0 !important; box-shadow: none; opacity: 1; }
  `;

  const SETTINGS_NAV = [["", ["Display", "Library gaps", "Import, export"]], ["Libraries", ["n", "p", "j", "s", "w", "a", "z"]], ["Films and shows", ["r", "o", "l"]], ["Downloads", ["d", "t", "k", "c"]]];

  function openSettings() {
    if (document.getElementById("library-badges-settings")) return;
    closeCard();
    const host = document.createElement("div");
    host.id = "library-badges-settings";
    // Closed, so the page cannot reach into the form
    const shadow = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = settingsStyle();
    const form = document.createElement("form");
    form.noValidate = true;
    form.setAttribute("role", "dialog");
    form.setAttribute("aria-modal", "true");
    form.setAttribute("aria-label", "Library Badges settings");
    setHtml(form, `
      <header><h2>Library Badges</h2><button type="button" class="x" aria-label="Close">✕</button></header>
      <select class="jump" aria-label="Section"></select>
      <div class="main"><nav aria-label="Sections"></nav><div class="body"></div></div>
      <footer><button type="button" class="test-all">Test all</button><span class="note"></span><button type="button" class="cancel"></button><button type="submit" class="primary">Save</button></footer>
    `);
    const body = form.querySelector(".body");
    const nav = form.querySelector("nav");
    const jump = form.querySelector(".jump");
    const note = form.querySelector(".note");
    const cancel = form.querySelector(".cancel");
    const save = form.querySelector(".primary");
    const inputs = {};
    const tests = [];
    const sections = new Map();
    const saved = getSettings();
    const formValues = () =>
      Object.fromEntries(Object.entries(inputs).map(([key, input]) => [key, input.type === "password" && !input.value ? saved[key] : input.value]));

    const addSection = (id, name, hint) => {
      const section = document.createElement("section");
      section.hidden = true;
      const title = document.createElement("div");
      title.className = "title";
      const heading = document.createElement("h3");
      heading.textContent = name;
      title.append(...(ICONS[id] ? [iconSvg(id)] : []), heading);
      const text = document.createElement("p");
      text.className = "hint";
      text.textContent = hint;
      section.append(title, text);
      body.append(section);
      sections.set(id, { section, title, name });
      return sections.get(id);
    };

    for (const group of SETTINGS_FORM) {
      const id = group.code || group.name;
      const server = SERVERS[group.code];
      const { section, title } = addSection(id, group.name, group.hint);
      for (const [key, text, type, extra] of group.fields) {
        const label = document.createElement("label");
        const caption = document.createElement("span");
        caption.textContent = text;
        let input;
        if (type === "select") {
          input = document.createElement("select");
          for (const [value, optionText] of extra) input.append(new Option(optionText, value));
          input.value = extra.some(([value]) => value === saved[key].toLowerCase()) ? saved[key].toLowerCase() : extra[0][0];
        } else {
          input = document.createElement("input");
          input.type = type;
          // Saved secrets are never put back into the page; a blank field keeps them
          const keepSecret = type === "password" && saved[key];
          input.value = keepSecret ? "" : saved[key];
          input.placeholder = keepSecret ? "Saved (leave blank to keep)" : extra || "";
          input.autocomplete = "off";
          input.spellcheck = false;
        }
        inputs[key] = input;
        label.append(caption, input);
        label.dataset.key = key;
        section.append(label);
      }
      if (!server) continue;
      const test = document.createElement("button");
      test.type = "button";
      test.textContent = "Test";
      title.append(test);
      const status = document.createElement("p");
      status.className = "status";
      status.setAttribute("role", "status");
      section.append(status);
      const dot = document.createElement("span");
      let result = "";
      let run = 0;
      const syncDot = () => {
        const on = server.configured(normalizeSettings(formValues()));
        dot.className = `dot ${on ? result : "off"}`;
        dot.title = !on ? "Off" : result === "ok" ? "Connected" : result === "fail" ? "Test failed" : "Set up, not tested";
      };
      const runTest = async () => {
        const s = normalizeSettings(formValues());
        const current = ++run;
        status.className = "status";
        if (!server.configured(s)) {
          status.textContent = "Fill in the required fields first";
          return;
        }
        status.textContent = "Testing…";
        const [outcome, message] = await server.test(s).then((text) => ["ok", `✓ ${text}`], (error) => ["fail", `✕ ${error.message}`]);
        if (current !== run) return;
        result = outcome;
        status.className = `status ${outcome}`;
        status.textContent = message;
        syncDot();
      };
      test.addEventListener("click", runTest);
      // Editing a service drops its last test result
      section.addEventListener("input", () => {
        run++;
        result = "";
        status.className = "status";
        status.textContent = "";
        syncDot();
      });
      tests.push({ dot, syncDot, code: group.code, run: () => server.configured(normalizeSettings(formValues())) && runTest() });
    }
    const gaps = addSection("Library gaps", "Library gaps", "Items that are in at least one of your other libraries but not in this one, from the cached library index.");
    const transfer = addSection("Import, export", "Import, export", "Copies every saved setting, including passwords and tokens, to another browser through the clipboard. Importing reloads the page.");
    const buttons = document.createElement("div");
    buttons.className = "buttons";
    for (const [text, run] of [["Export settings", exportSettings], ["Import settings", importSettings], ["Refresh library index", clearIndexes]]) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = text;
      button.addEventListener("click", run);
      buttons.append(button);
    }
    transfer.section.append(buttons);

    const show = (id) => {
      closeCard();
      for (const [other, { section }] of sections) section.hidden = other !== id;
      for (const button of nav.querySelectorAll("button")) button.setAttribute("aria-current", button.dataset.id === id);
      jump.value = id;
      body.scrollTop = 0;
      if (id === "Library gaps" && !gaps.section.querySelector(".gap-tools, .empty")) gaps.section.append(libraryGaps(saved));
    };
    for (const [heading, ids] of SETTINGS_NAV) {
      if (heading) {
        const small = document.createElement("small");
        small.textContent = heading;
        nav.append(small);
      }
      for (const id of ids) {
        const { name } = sections.get(id);
        const button = document.createElement("button");
        button.type = "button";
        button.dataset.id = id;
        button.append(...(ICONS[id] ? [iconSvg(id)] : []), name);
        const test = tests.find(({ code }) => code === id);
        if (test) {
          button.append(test.dot);
          test.syncDot();
        }
        button.addEventListener("click", () => show(id));
        nav.append(button);
        jump.append(new Option(name, id));
      }
    }
    jump.addEventListener("change", () => show(jump.value));
    form.querySelector(".test-all").addEventListener("click", () => tests.forEach(({ run }) => run()));

    const feishinRow = body.querySelector('label[data-key="feishinUrl"]');
    const syncFeishin = () => (feishinRow.hidden = inputs.navidromePlayer.value !== "feishin");
    inputs.navidromePlayer.addEventListener("change", syncFeishin);
    syncFeishin();

    const initial = JSON.stringify(formValues());
    const dirty = () => JSON.stringify(formValues()) !== initial;
    const syncDirty = () => {
      const changed = dirty();
      note.className = changed ? "note dirty" : "note";
      note.textContent = changed ? "Unsaved changes" : "Saved on this device only.";
      cancel.textContent = changed ? "Discard" : "Close";
      save.disabled = !changed;
    };
    form.addEventListener("input", syncDirty);
    syncDirty();

    const close = () => {
      closeCard();
      host.remove();
    };
    // Only Discard drops edits; closing any other way asks for a choice first
    const requestClose = () => {
      if (!dirty()) return close();
      note.textContent = "Save or discard your changes first.";
      save.focus();
    };
    cancel.addEventListener("click", close);
    form.querySelector(".x").addEventListener("click", requestClose);
    // The shadow root is closed, so the host cannot see which element was pressed; the form flags its own presses
    let pressedForm = false;
    form.addEventListener("pointerdown", () => (pressedForm = true));
    host.addEventListener("pointerdown", () => {
      if (!pressedForm) requestClose();
      pressedForm = false;
    });
    for (const type of ["keydown", "keyup", "keypress"]) {
      host.addEventListener(type, (event) => {
        event.stopPropagation();
        if (type === "keydown" && event.key === "Escape") requestClose();
      });
    }
    // Tab stays inside the window
    form.addEventListener("keydown", (event) => {
      if (event.key !== "Tab") return;
      const stops = [...form.querySelectorAll("button, input, select, a[href]")].filter((el) => !el.disabled && el.offsetParent);
      const edge = event.shiftKey ? stops[0] : stops.at(-1);
      if (shadow.activeElement !== edge) return;
      event.preventDefault();
      (event.shiftKey ? stops.at(-1) : stops[0]).focus();
    });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const values = normalizeSettings(formValues());
      Promise.all(SETTING_KEYS.map((key) => gm.set(key, values[key]))).then(() => location.reload());
    });

    shadow.append(style, form);
    document.documentElement.append(host);
    const fresh = !URL_KEYS.some((key) => saved[key]);
    show(fresh ? "n" : "Display");
    (fresh ? inputs.navidromeUrl : nav.querySelector('[aria-current="true"]')).focus();
  }

  // Lists what each library is missing compared with the others, from the cached indexes.
  const GAPS_PAGE = 100;

  function libraryGaps(s) {
    const view = document.createElement("div");
    const choices = [];
    const empty = [];
    for (const [kind, noun, one, site] of [["music", "albums", "album", "RateYourMusic"], ["films", "films and shows", "film or show", "Letterboxd"], ["videos", "YouTube videos", "YouTube video", "YouTube"]]) {
      if (INDEX_SOURCES[kind].filter(([, server]) => server.configured(s)).length < 2) continue;
      const index = gm.get(`index:${kind}`, null);
      if (!index?.groups) {
        empty.push(`No ${noun} index yet. Open a ${site} page to build it.`);
        continue;
      }
      const codes = INDEX_SOURCES[kind].map(([code]) => code).filter((code) => index.groups.some((group) => group[code]));
      for (const code of codes) {
        const missing = index.groups.filter((group) => !group[code] && codes.some((other) => other !== code && group[other]));
        missing.sort((a, b) => a._.localeCompare(b._));
        choices.push({ kind, code, missing, text: `${SERVER_NAMES[code]} is missing ${missing.length} ${missing.length === 1 ? one : noun}` });
      }
    }
    if (!choices.length && !empty.length) empty.push("Set up two libraries that hold the same kind of media to compare them.");
    for (const text of empty) {
      const line = document.createElement("p");
      line.className = "hint empty";
      line.textContent = text;
      view.append(line);
    }
    if (!choices.length) return view;

    const tools = document.createElement("div");
    tools.className = "gap-tools";
    const choice = document.createElement("select");
    choice.setAttribute("aria-label", "Library");
    choice.append(...choices.map(({ text }, i) => new Option(text, i)));
    const search = document.createElement("input");
    search.type = "search";
    search.placeholder = "Search";
    search.setAttribute("aria-label", "Search the list");
    const copy = document.createElement("button");
    copy.type = "button";
    tools.append(choice, search, copy);
    const list = document.createElement("ul");
    list.className = "gap-list";
    const more = document.createElement("button");
    more.type = "button";
    more.className = "more";
    view.append(tools, list, more);

    let hrefs = makeHrefs(s, "");
    let shown = [];
    let limit = GAPS_PAGE;
    const rowOf = (group, { kind, code }) => {
      const row = document.createElement("li");
      const name = document.createElement("span");
      name.textContent = group._;
      const [artist, ...title] = group._.split(" — ");
      const item = kind === "music" ? { artists: [artist], title: title.join(" — ") } : kind === "films" ? filmItem(group) : { title: group._ };
      const strip = createStrip({ kind, settings: s, owned: orderedOwned(group, kind), hrefs, note: kind === "music" ? null : { watched: !!group.w }, download: { kind, item, hidden: kind !== "music" || code !== "n" || s.displayGet === "off" } }, false);
      row.append(name, ...(strip ? [strip] : []));
      return row;
    };
    const render = () => {
      const current = choices[choice.value];
      const query = search.value.trim().toLowerCase();
      shown = query ? current.missing.filter((group) => group._.toLowerCase().includes(query)) : current.missing;
      list.replaceChildren(...shown.slice(0, limit).map((group) => rowOf(group, current)));
      if (!shown.length) list.append(Object.assign(document.createElement("li"), { textContent: query ? "Nothing matches." : "Nothing missing." }));
      more.hidden = shown.length <= limit;
      more.textContent = `Show ${Math.min(GAPS_PAGE, shown.length - limit)} more`;
      copy.textContent = `Copy ${shown.length}`;
      copy.disabled = !shown.length;
    };
    const restart = () => {
      limit = GAPS_PAGE;
      render();
    };
    let timer = null;
    choice.addEventListener("change", restart);
    // The list's own controls aren't settings, so they don't count as unsaved changes
    tools.addEventListener("input", (event) => event.stopPropagation());
    search.addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(restart, 150);
    });
    search.addEventListener("keydown", (event) => {
      if (event.key === "Enter") event.preventDefault();
    });
    more.addEventListener("click", () => {
      limit += GAPS_PAGE;
      render();
    });
    copy.addEventListener("click", async () => {
      const text = shown.map((group) => group._).join("\n");
      try {
        await navigator.clipboard.writeText(text);
        copy.textContent = "Copied";
      } catch {
        prompt("Copy the list:", text);
      }
      setTimeout(() => (copy.textContent = `Copy ${shown.length}`), 1500);
    });
    render();
    if (plex.configured(s)) {
      plex.machine(s).then((machine) => {
        hrefs = makeHrefs(s, machine);
        render();
      }, () => {});
    }
    return view;
  }

  function filmItem(group) {
    const [, title, year] = group._.match(/^(.*) \((\d{4})\)$/) || [null, group._, ""];
    return { title, year };
  }

  function iconSvg(code) {
    const icon = ICONS[code];
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", icon.viewBox);
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", icon.path);
    path.setAttribute("fill", icon.color);
    svg.append(path);
    return svg;
  }

  // ---------------------------------------------------------------------------
  // HTTP
  // ---------------------------------------------------------------------------
  // Resolves the response text, or null for a 404.
  function requestText(url, headers = {}) {
    const host = new URL(url).host;
    return new Promise((resolve, reject) => {
      gm.request({
        method: "GET",
        url,
        headers,
        timeout: 20000,
        onload: (res) => {
          if (res.status === 404) return resolve(null);
          if (res.status < 200 || res.status >= 300) return reject(Object.assign(new Error(`${host} answered HTTP ${res.status}`), { status: res.status }));
          resolve(res.responseText);
        },
        onerror: (message) => reject(new Error(typeof message === "string" ? message : `Could not reach ${host}`)),
        ontimeout: () => reject(new Error(`${host} timed out`)),
      });
    });
  }

  async function request(url, headers = {}) {
    const text = await requestText(url, { Accept: "application/json", ...headers });
    if (text === null) return null;
    try {
      return JSON.parse(text);
    } catch {
      throw new Error(`${new URL(url).host} returned invalid JSON`);
    }
  }

  // For services that are only linked to: checks that the page answers at all.
  function reach(url) {
    const host = new URL(url).host;
    return new Promise((resolve, reject) => {
      gm.request({
        method: "GET",
        url,
        timeout: 10000,
        onload: (res) => (res.status < 500 ? resolve(`Reachable (HTTP ${res.status})`) : reject(new Error(`${host} answered HTTP ${res.status}`))),
        onerror: (message) => reject(new Error(typeof message === "string" ? message : `Could not reach ${host}`)),
        ontimeout: () => reject(new Error(`${host} timed out`)),
      });
    });
  }

  // ---------------------------------------------------------------------------
  // Matching
  // ---------------------------------------------------------------------------
  // NFKD also folds full-width characters ("０", "［ ］") into their plain forms.
  // keepLive keeps "Live at" wording, so a live album still reads as one when titles are compared by how they begin.
  function normalizeTitle(title, keepLive = false) {
    return String(title || "")
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/['"’“”`]/g, "")
      .replace(/\bvolume\b/g, "vol")
      .replace(/\binstrumentals\b/g, "instrumental")
      .replace(/\b(?:a\s*cc?app?ellas?|acc?app?ellas?)\b/g, "acapella")
      .replace(/\b(instrumental|acapella)\s+(?:version|edition|album|mix)\b/g, "$1")
      .replace(/\bremix(?:es|ed)\b/g, "remix")
      .replace(/\s+[-–—]\s+single\s*$/, "")
      .replace(/(\S)\s+(?:feat|ft|featuring)\.?\s+[^([{]+$/, "$1")
      .replace(/([^\s([{])([([{])/g, "$1 $2")
      // An instrumental or a cappella version is its own release, so its bracket stays unless it's a bundle with more.
      .replace(/\s*[([{][^)\]}]*\b(?:deluxe|expanded|anniversary|remaster(?:ed|s)?|special|bonus|clean|explicit|editions?|re-?issue|mono|stereo|versions?|cuts?|box set|collectors?|b[\s-]?sides?|ep|single|feat|ft|featuring|with|dj\s+mix)\b[^)\]}]*[)\]}]/gi,
        (bracket) => (/\b(?:instrumental|acapella)\b/.test(bracket) && !/\b(?:with|and|plus)\b|[+&]/.test(bracket) ? bracket : ""))
      .replace(/\s*[([{]\s*(?:the\s+)?(?:original\s+|official\s+)?(?:(?:video\s+)?game\s+|motion\s+picture\s+|television\s+|tv\s+|series\s+)?(?:soundtrack|score|ost)(?:\s+album)?\s*[)\]}]/gi, "")
      .replace(/\s*[([{]\s*(?:ost|original\s+soundtrack)\s+from\b[^)\]}]*[)\]}]/gi, "")
      .replace(/\s*[([{]\s*(?:original\s+)?music\s+(?:from|for)\s+(?:and\s+inspired\s+by\s+)?(?:the\s+)?(?:original\s+)?(?:motion\s+picture|film|series|game)\b[^)\]}]*[)\]}]/gi, "")
      .replace(/(\S)\s+(?:original\s+)?(?:(?:video\s+)?game\s+|motion\s+picture\s+)?soundtrack\s*$/i, "$1")
      .replace(/(\S)\s+original\s+(?:motion\s+picture\s+)?score\s*$/i, "$1")
      .replace(/\s*[-:–—]\s*[^-:–—]*\b(?:deluxe|expanded|anniversary|remaster(?:ed|s)?|editions?|re-?issue|b[\s-]?sides?)\b[^-:–—]*$/gi, "")
      .replace(/\s*[([{]\d{4}[)\]}]/g, "")
      .replace(/(^|[-:–—]\s*)(?:recorded\s+)?live\s+(?:at|from|in)\s+(?:the\s+)?/gi, (wording, separator) => (keepLive ? wording : separator))
      .replace(/\s*\+\s*/g, " and ")
      .replace(/[^\p{L}\p{N}\s]/gu, "")
      .replace(/\b(?:pt|part)\s+(\d+|[ivx]+)\b/g, "$1")
      .replace(/(\S)\s+(?:original\s+)?(?:(?:video\s+)?game\s+|motion\s+picture\s+)?soundtrack\s*$/, "$1")
      .replace(/\s+(?:\d+(?:st|nd|rd|th)\s+anniversary|(?:super\s+)?deluxe|expanded|(?:\d{4}\s+)?remastered)(?:\s+(?:edition|version))?\s*$/, "")
      .replace(/\s+ep\s*$/, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  // Title keys for matching, with and without a leading artist name.
  function titleKeys(artist, title) {
    const key = matchKey(normalizeTitle(title)) || symbolKey(title);
    const prefix = matchKey(artist);
    return prefix && key.length > prefix.length && key.startsWith(prefix) ? [key, key.slice(prefix.length)] : [key];
  }

  // ---------------------------------------------------------------------------
  // Library servers
  // ---------------------------------------------------------------------------
  // MD5 of a string's UTF-8 bytes, for Subsonic token auth (Web Crypto has no MD5).
  function md5Hex(text) {
    const bytes = new TextEncoder().encode(text);
    const words = new Uint32Array(((bytes.length + 8) >> 6) * 16 + 16);
    bytes.forEach((byte, i) => (words[i >> 2] |= byte << ((i % 4) * 8)));
    words[bytes.length >> 2] |= 0x80 << ((bytes.length % 4) * 8);
    words[words.length - 2] = bytes.length * 8;
    words[words.length - 1] = Math.floor(bytes.length / 0x20000000);
    const shifts = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
    const k = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0);
    let [a0, b0, c0, d0] = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476];
    for (let block = 0; block < words.length; block += 16) {
      let [a, b, c, d] = [a0, b0, c0, d0];
      for (let i = 0; i < 64; i++) {
        const round = i >> 4;
        const f = round === 0 ? (b & c) | (~b & d) : round === 1 ? (d & b) | (~d & c) : round === 2 ? b ^ c ^ d : c ^ (b | ~d);
        const g = round === 0 ? i : round === 1 ? (5 * i + 1) % 16 : round === 2 ? (3 * i + 5) % 16 : (7 * i) % 16;
        const sum = (a + f + k[i] + words[block + g]) | 0;
        const shift = shifts[round * 4 + (i % 4)];
        [a, d, c] = [d, c, b];
        b = (b + ((sum << shift) | (sum >>> (32 - shift)))) | 0;
      }
      [a0, b0, c0, d0] = [(a0 + a) | 0, (b0 + b) | 0, (c0 + c) | 0, (d0 + d) | 0];
    }
    return [a0, b0, c0, d0].map((n) => [0, 8, 16, 24].map((bit) => ((n >>> bit) & 0xff).toString(16).padStart(2, "0")).join("")).join("");
  }

  const navidrome = {
    configured: (s) => s.navidromeUrl && s.navidromeUser && s.navidromePassword,
    async call(s, method, params) {
      // Token auth, so the password itself never appears in a URL or a server log
      const salt = [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, "0")).join("");
      const query = new URLSearchParams({ u: s.navidromeUser, t: md5Hex(s.navidromePassword + salt), s: salt, v: "1.16.1", c: "library-badges", f: "json", ...params });
      const data = await request(`${s.navidromeUrl}/rest/${method}?${query}`);
      const body = data?.["subsonic-response"];
      if (!body || body.status !== "ok") throw new Error(body?.error?.message || `Navidrome ${method} failed`);
      return body;
    },
    async test(s) {
      const body = await this.call(s, "ping", {});
      return `Connected${body.serverVersion ? ` to Navidrome ${body.serverVersion}` : ""}`;
    },
    async indexAlbums(s) {
      const albums = [];
      for (let offset = 0; ; offset += 500) {
        const body = await this.call(s, "getAlbumList2", { type: "alphabeticalByName", size: "500", offset: String(offset) });
        const page = body.albumList2?.album || [];
        for (const a of page) albums.push({ id: a.id, title: a.name, artist: a.artist, artists: (a.artists || []).map((x) => x.name), credits: a.artists?.length ? a.artists : [{ id: a.artistId, name: a.artist }], releaseId: a.musicBrainzId });
        if (page.length < 500) return albums;
      }
    },
    // Album artists, with the MusicBrainz IDs that album lists leave out.
    async indexArtists(s) {
      const body = await this.call(s, "getArtists", {});
      return (body.artists?.index || []).flatMap((letter) => letter.artist || []).filter((a) => a.albumCount).map((a) => ({ id: a.id, name: a.name, mbid: a.musicBrainzId }));
    },
    artistLink(s, id) {
      return s.navidromePlayer.toLowerCase() === "feishin" && s.feishinUrl
        ? `${s.feishinUrl}/#/library/album-artists/${id}`
        : `${s.navidromeUrl}/app/#/artist/${id}/show`;
    },
    link(s, item) {
      return s.navidromePlayer.toLowerCase() === "feishin" && s.feishinUrl
        ? `${s.feishinUrl}/#/library/albums/${item.id}`
        : `${s.navidromeUrl}/app/#/album/${item.id}/show`;
    },
  };

  const plex = {
    configured: (s) => s.plexUrl && s.plexToken,
    get(s, path) {
      return request(`${s.plexUrl}${path}`, { "X-Plex-Token": s.plexToken });
    },
    async sections(s, type) {
      const data = await this.get(s, "/library/sections");
      return (data?.MediaContainer?.Directory || []).filter((d) => d.type === type).map((d) => d.key);
    },
    async test(s) {
      const data = await this.get(s, "/library/sections");
      const sections = data?.MediaContainer?.Directory;
      if (!sections) throw new Error("No Plex server at this address");
      return `Connected, ${sections.length} libraries`;
    },
    // Resolution, dynamic range, size, languages and watched state of one film, or the season and episode counts of a show.
    async details(s, id) {
      const m = (await this.get(s, `/library/metadata/${id}`))?.MediaContainer?.Metadata?.[0];
      if (!m) return null;
      if (m.type === "show") return { seasons: m.childCount, episodes: m.leafCount, watched: m.leafCount > 0 && m.viewedLeafCount === m.leafCount };
      const media = widest(m.Media, (version) => version.width);
      const streams = media?.Part?.[0]?.Stream || [];
      const video = streams.find((stream) => stream.streamType === 1);
      const range = video?.DOVIPresent ? "Dolby Vision" : /smpte2084|arib-std-b67/.test(video?.colorTrc || "") ? "HDR" : "";
      return {
        quality: [RESOLUTIONS[media?.videoResolution] || media?.videoResolution, range].filter(Boolean).join(" "),
        resolution: resolutionOf(video?.width, video?.height),
        size: (media?.Part || []).reduce((sum, part) => sum + (part.size || 0), 0),
        watched: m.viewCount > 0,
        audio: streams.find((stream) => stream.streamType === 2)?.languageCode || "",
        subtitles: streams.filter((stream) => stream.streamType === 3).map((stream) => stream.languageCode || ""),
      };
    },
    async machine(s) {
      const cacheKey = `plexMachine:${s.plexUrl}`;
      let machine = gm.get(cacheKey, "");
      if (!machine) {
        const data = await this.get(s, "/identity");
        machine = data?.MediaContainer?.machineIdentifier || "";
        if (machine) gm.set(cacheKey, machine);
      }
      return machine;
    },
    async link(s, item) {
      return plexHref(await this.machine(s), item.id);
    },
    async pages(s, path) {
      const items = [];
      for (let start = 0; ; start += INDEX_PAGE) {
        const data = await this.get(s, `${path}${path.includes("?") ? "&" : "?"}X-Plex-Container-Start=${start}&X-Plex-Container-Size=${INDEX_PAGE}`);
        const page = data?.MediaContainer?.Metadata || [];
        items.push(...page);
        if (page.length < INDEX_PAGE) return items;
      }
    },
    async indexAlbums(s) {
      const albums = [];
      for (const key of await this.sections(s, "artist")) {
        for (const m of await this.pages(s, `/library/sections/${key}/all?type=9&includeGuids=1`)) {
          const mbid = (m.Guid || []).map((g) => g.id).find((id) => id.startsWith("mbid://"));
          albums.push({ id: m.ratingKey, title: m.title, artist: m.parentTitle, credits: [{ id: m.parentRatingKey, name: m.parentTitle }], releaseId: mbid ? mbid.slice(7) : null });
        }
      }
      return albums;
    },
    async indexFilms(s) {
      const films = [];
      for (const [type, sectionType] of [["movie", "movie"], ["tv", "show"]]) {
        for (const key of await this.sections(s, sectionType)) {
          for (const m of await this.pages(s, `/library/sections/${key}/all?includeGuids=1`)) {
            if (youtubeIdOf(m.Media?.[0]?.Part?.[0]?.file)) continue;
            const guid = (prefix) => (m.Guid || []).map((g) => g.id).find((id) => id.startsWith(prefix))?.slice(prefix.length);
            const watched = type === "movie" ? m.viewCount > 0 : m.leafCount > 0 && m.viewedLeafCount >= m.leafCount;
            films.push({ id: m.ratingKey, titles: [m.title, m.originalTitle], year: m.year, type, tmdb: guid("tmdb://"), imdb: guid("imdb://"), tvdb: guid("tvdb://"), watched });
          }
        }
      }
      return films;
    },
    async indexVideos(s) {
      const videos = [];
      for (const key of await this.sections(s, "movie")) {
        for (const m of await this.pages(s, `/library/sections/${key}/all`)) {
          const video = youtubeIdOf(m.Media?.[0]?.Part?.[0]?.file);
          if (video) videos.push({ id: m.ratingKey, titles: [m.title], video, watched: m.viewCount > 0 });
        }
      }
      return videos;
    },
  };

  const RESOLUTIONS = { "4k": "4K", 1080: "1080p", 720: "720p", 576: "576p", 480: "480p", sd: "SD" };

  // A film can have several versions; its details describe the best one.
  function widest(versions, widthOf) {
    return (versions || []).reduce((best, version) => ((widthOf(version) || 0) > (widthOf(best) || 0) ? version : best), versions?.[0]);
  }

  // Widescreen films are short and 4:3 films are narrow, so either dimension can decide.
  function resolutionOf(width, height) {
    if (!width && !height) return "";
    if (width >= 3200 || height >= 2000) return "4K";
    if (width >= 1700 || height >= 1000) return "1080p";
    return width >= 1200 || height >= 700 ? "720p" : "SD";
  }

  // yt-dlp puts the video ID in brackets at the start or end of the file name: "[dQw4w9WgXcQ] Title.mkv" or "Title [dQw4w9WgXcQ].mkv".
  function youtubeIdOf(path) {
    const name = String(path || "").split(/[\\/]/).pop();
    const match = name.match(/^\[([\w-]{11})\]|\[([\w-]{11})\]\.\w+$/);
    const id = match?.[1] || match?.[2];
    return id && !/^(?:WEB|Blu|HDTV|DVD|Remux|SDTV|Raw|tmdb|imdb|tvdb|x26[45]|h26[45]|HEVC|AVC|HDR)|\d{3,4}[pi](?![a-z0-9])/i.test(id) ? id : null;
  }

  function plexHref(machine, id) {
    return machine ? `https://app.plex.tv/desktop/#!/server/${machine}/details?key=${encodeURIComponent(`/library/metadata/${id}`)}` : null;
  }

  const jellyfin = {
    configured: (s) => s.jellyfinUrl && s.jellyfinApiKey,
    async items(s, params) {
      const query = new URLSearchParams({ Recursive: "true", CollapseBoxSetItems: "false", Fields: "ProviderIds", ...params });
      const data = await request(`${s.jellyfinUrl}/Items?${query}`, { Authorization: `MediaBrowser Token="${s.jellyfinApiKey}"` });
      return data?.Items || [];
    },
    async test(s) {
      const info = await request(`${s.jellyfinUrl}/System/Info`, { Authorization: `MediaBrowser Token="${s.jellyfinApiKey}"` });
      if (!info?.Version) throw new Error("No Jellyfin server at this address");
      if (s.jellyfinUser) await this.userId(s);
      return `Connected to ${info.ServerName || "Jellyfin"} ${info.Version}`;
    },
    // Watched state is per user, and an API key isn't tied to one, so the chosen user (or the first administrator) is used.
    async userId(s) {
      const cacheKey = `jellyfinUser:${s.jellyfinUrl}:${s.jellyfinUser}`;
      let id = gm.get(cacheKey, "");
      if (!id) {
        const users = (await request(`${s.jellyfinUrl}/Users`, { Authorization: `MediaBrowser Token="${s.jellyfinApiKey}"` })) || [];
        const user = s.jellyfinUser
          ? users.find((u) => u.Name.toLowerCase() === s.jellyfinUser.toLowerCase())
          : users.find((u) => u.Policy?.IsAdministrator) || users[0];
        if (s.jellyfinUser && !user) throw new Error(`No Jellyfin user named ${s.jellyfinUser}`);
        id = user?.Id || "";
        if (id) gm.set(cacheKey, id);
      }
      return id;
    },
    async details(s, id) {
      const userId = await this.userId(s).catch(() => "");
      const item = (await this.items(s, { Ids: id, Fields: "MediaSources,ChildCount,RecursiveItemCount", ...(userId ? { userId } : {}) }))[0];
      if (!item) return null;
      if (item.Type === "Series") {
        const episodes = await this.items(s, { ParentId: id, IncludeItemTypes: "Episode", Fields: "", EnableImages: "false", ...(userId ? { userId } : {}) });
        return { seasons: item.ChildCount, episodes: episodes.length, watched: !!item.UserData?.Played };
      }
      const source = widest(item.MediaSources, (version) => version.MediaStreams?.find((stream) => stream.Type === "Video")?.Width);
      const streams = source?.MediaStreams || [];
      const video = streams.find((stream) => stream.Type === "Video");
      const rangeType = String(video?.VideoRangeType || "");
      const range = rangeType.startsWith("DOVI") ? "Dolby Vision" : /HDR|HLG/.test(rangeType) ? "HDR" : "";
      return {
        quality: [resolutionOf(video?.Width, video?.Height), range].filter(Boolean).join(" "),
        resolution: resolutionOf(video?.Width, video?.Height),
        size: source?.Size || 0,
        watched: !!item.UserData?.Played,
        audio: streams.find((stream) => stream.Type === "Audio")?.Language || "",
        subtitles: streams.filter((stream) => stream.Type === "Subtitle").map((stream) => stream.Language || ""),
      };
    },
    async pages(s, params) {
      const items = [];
      for (let start = 0; ; start += INDEX_PAGE) {
        const page = await this.items(s, { EnableImages: "false", EnableUserData: "false", StartIndex: String(start), Limit: String(INDEX_PAGE), ...params });
        items.push(...page);
        if (page.length < INDEX_PAGE) return items;
      }
    },
    async indexAlbums(s) {
      const items = await this.pages(s, { IncludeItemTypes: "MusicAlbum" });
      return items.map((i) => ({
        id: i.Id,
        title: i.Name,
        artist: i.AlbumArtist,
        artists: (i.AlbumArtists || []).map((a) => a.Name),
        credits: (i.AlbumArtists || []).map((a) => ({ id: a.Id, name: a.Name })),
        releaseId: i.ProviderIds?.MusicBrainzAlbum || null,
        groupId: i.ProviderIds?.MusicBrainzReleaseGroup || null,
      }));
    },
    async userData(s) {
      const userId = await this.userId(s).catch(() => "");
      return userId ? { userId, EnableUserData: "true" } : {};
    },
    // Watched items come from one filtered query alongside the index pages; asking every page for user data is slower.
    async playedIds(s) {
      const { userId } = await this.userData(s);
      if (!userId) return new Set();
      const items = await this.items(s, { IncludeItemTypes: "Movie,Series", Filters: "IsPlayed", Fields: "", EnableImages: "false", EnableUserData: "false", userId });
      return new Set(items.map((i) => i.Id));
    },
    async indexFilms(s) {
      const [items, played] = await Promise.all([
        this.pages(s, { IncludeItemTypes: "Movie,Series", Fields: "OriginalTitle,ProviderIds,Path" }),
        this.playedIds(s).catch(() => new Set()),
      ]);
      return items.filter((i) => !this.youtubeId(i)).map((i) => ({
        id: i.Id,
        titles: [i.Name, i.OriginalTitle],
        year: i.ProductionYear,
        type: i.Type === "Series" ? "tv" : "movie",
        tmdb: i.ProviderIds?.Tmdb,
        imdb: i.ProviderIds?.Imdb,
        tvdb: i.ProviderIds?.Tvdb,
        watched: played.has(i.Id),
      }));
    },
    youtubeId(item) {
      const id = item.ProviderIds?.YoutubeMetadata;
      return /^[\w-]{11}$/.test(id || "") ? id : youtubeIdOf(item.Path);
    },
    async indexVideos(s) {
      const [items, played] = await Promise.all([this.pages(s, { IncludeItemTypes: "Movie", Fields: "ProviderIds,Path" }), this.playedIds(s).catch(() => new Set())]);
      return items.map((i) => ({ id: i.Id, titles: [i.Name], video: this.youtubeId(i), watched: played.has(i.Id) })).filter((v) => v.video);
    },
    link(s, item) {
      return `${s.jellyfinUrl}/web/#/details?id=${item.id}`;
    },
  };

  // Streaming Library holds one service's saved albums and followed artists; one container for Spotify, one for Tidal.
  function streamingLibrary(provider, label, urlKey, idsKey) {
    const idOf = (uri, kind) => String(uri || "").replace(`${provider}:${kind}:`, "");
    return {
      configured: (s) => s[urlKey],
      async test(s) {
        const meta = await request(`${s[urlKey]}/api/meta`);
        if (!meta?.library) throw new Error("No Streaming Library at this address");
        if ((meta.provider || "spotify") !== provider) throw new Error(`This Streaming Library holds ${meta.provider}, not ${label}`);
        return `Connected, ${meta.library.albums} saved albums`;
      },
      async indexAlbums(s) {
        const albums = [];
        for (let offset = 0; ; offset += 200) {
          const data = await request(`${s[urlKey]}/api/albums?limit=200&offset=${offset}&sort=name-asc`);
          const page = data?.items || [];
          for (const a of page) {
            const ids = [a.uri, ...(a.editions || []).map((e) => e.uri)].map((uri) => idOf(uri, "album"));
            albums.push({ id: ids[0], title: a.name, artist: a.artist, credits: [{ id: idOf(a.artistUri, "artist"), name: a.artist }], [idsKey]: ids });
          }
          if (page.length < 200) return albums;
        }
      },
      // Followed artists.
      async indexArtists(s) {
        const artists = [];
        for (let offset = 0; ; offset += 200) {
          const page = (await request(`${s[urlKey]}/api/artists?limit=200&offset=${offset}&sort=name-asc`))?.items || [];
          for (const a of page) artists.push({ id: idOf(a.uri, "artist"), name: a.name });
          if (page.length < 200) return artists;
        }
      },
      latest: async (s) => (await request(`${s[urlKey]}/api/meta`))?.library?.syncedAt,
    };
  }
  const spotify = streamingLibrary("spotify", "Spotify", "spicetifyLibraryUrl", "spotifyIds");
  const tidal = streamingLibrary("tidal", "Tidal", "tidalLibraryUrl", "tidalIds");
  const apple = streamingLibrary("apple", "Apple Music", "appleLibraryUrl", "appleIds");
  const deezerLibrary = streamingLibrary("deezer", "Deezer", "deezerLibraryUrl", "deezerIds");

  // ---------------------------------------------------------------------------
  // Request and download services (only linked to; nothing is requested or downloaded automatically)
  // ---------------------------------------------------------------------------
  const radarr = {
    configured: (s) => s.radarrUrl,
    get(s, path) {
      return request(`${s.radarrUrl}/api/v3${path}`, { "X-Api-Key": s.radarrApiKey });
    },
    async test(s) {
      if (!s.radarrApiKey) return reach(s.radarrUrl);
      const status = await this.get(s, "/system/status");
      return `Connected to Radarr ${status?.version || ""}`.trim();
    },
    // Returns the movie (or null) and a short state such as "Downloaded (Bluray-2160p)" or "Downloading 43%".
    async movie(s, film) {
      if (!s.radarrApiKey) return { movie: null, state: null };
      const movie = (await this.get(s, `/movie?tmdbId=${film.tmdb}`))?.[0] || null;
      if (!movie) return { movie, state: "Not added" };
      if (movie.hasFile) return { movie, state: `Downloaded (${movie.movieFile?.quality?.quality?.name || "file on disk"})` };
      const queue = (await this.get(s, `/queue/details?movieId=${movie.id}`)) || [];
      const item = queue[0];
      if (item) return { movie, state: item.size ? `Downloading ${Math.round(((item.size - item.sizeleft) / item.size) * 100)}%` : "Queued" };
      return { movie, state: movie.monitored ? "Monitored, missing" : "Not monitored" };
    },
    link(s, film, movie) {
      return movie ? `${s.radarrUrl}/movie/${movie.titleSlug}` : `${s.radarrUrl}/add/new?term=${encodeURIComponent(`tmdb:${film.tmdb}`)}`;
    },
  };

  const deemix = {
    configured: (s) => s.deemixUrl,
    test: (s) => reach(s.deemixUrl),
    link: (s, album) => (album.deezerIds[0] ? `${s.deemixUrl}/album/${album.deezerIds[0]}` : `${s.deemixUrl}/search?term=${encodeURIComponent(albumQuery(album))}`),
  };

  const tidarr = {
    configured: (s) => s.tidarrUrl,
    test: (s) => reach(s.tidarrUrl),
    link: (s, album) => (album.tidalIds[0] ? `${s.tidarrUrl}/album/${album.tidalIds[0]}` : `${s.tidarrUrl}/search/${encodeURIComponent(albumQuery(album))}`),
  };

  const slskd = {
    configured: (s) => s.slskdUrl,
    test: (s) => reach(s.slskdUrl),
    link: (s) => `${s.slskdUrl}/searches`,
  };

  const sonarr = {
    configured: (s) => s.sonarrUrl,
    get(s, path) {
      return request(`${s.sonarrUrl}/api/v3${path}`, { "X-Api-Key": s.sonarrApiKey });
    },
    async test(s) {
      if (!s.sonarrApiKey) return reach(s.sonarrUrl);
      const status = await this.get(s, "/system/status");
      return `Connected to Sonarr ${status?.version || ""}`.trim();
    },
    term(show) {
      if (show.tvdb) return `tvdb:${show.tvdb}`;
      if (show.tmdb) return `tmdb:${show.tmdb}`;
      if (show.imdb) return `imdb:${show.imdb}`;
      return show.title;
    },
    // Returns the series (or null) and a short state such as "Complete, 62 episodes" or "50/62 episodes, 12 missing".
    async series(s, show) {
      if (!s.sonarrApiKey) return { series: null, state: null };
      const found = show.tvdb
        ? (await this.get(s, `/series?tvdbId=${show.tvdb}`))?.[0]
        : (await this.get(s, `/series/lookup?term=${encodeURIComponent(this.term(show))}`))?.find((result) => result.id);
      if (!found?.id) return { series: null, state: "Not added" };
      const series = (await this.get(s, `/series/${found.id}`)) || found;
      const stats = series.statistics || {};
      const have = stats.episodeFileCount || 0;
      const wanted = stats.episodeCount || 0;
      const state = have >= wanted ? `Complete, ${have} episodes` : `${have}/${wanted} episodes, ${wanted - have} missing`;
      return { series, state: series.monitored ? state : `${state}, not monitored` };
    },
    link(s, show, series) {
      return series ? `${s.sonarrUrl}/series/${series.titleSlug}` : `${s.sonarrUrl}/add/new?term=${encodeURIComponent(this.term(show))}`;
    },
  };

  const bandcamp = {
    configured: (s) => s.bandcampSearch === "on" && !/(^|\.)bandcamp\.com$/.test(location.hostname),
    test: () => reach("https://bandcamp.com/"),
    link: (s, album) => `https://bandcamp.com/search?q=${encodeURIComponent(albumQuery(album))}&item_type=${album.title ? "a" : "b"}`,
  };

  const letterboxd = {
    configured: (s) => s.letterboxdUser,
    async test(s) {
      if ((await requestText(`https://letterboxd.com/${encodeURIComponent(s.letterboxdUser)}/`)) === null) throw new Error(`No Letterboxd member named ${s.letterboxdUser}`);
      return "Found your profile";
    },
    // A member's page for a film only exists once they've logged it. Only checked on Letterboxd itself, where a
    // same-origin request passes Letterboxd's bot protection.
    async logged(s, slug) {
      const res = await fetch(`${location.origin}/${encodeURIComponent(s.letterboxdUser)}/film/${slug}/`, { method: "HEAD", credentials: "include" });
      if (res.status === 404) return false;
      if (!res.ok) throw new Error(`Letterboxd answered HTTP ${res.status}`);
      return true;
    },
  };

  function albumQuery(album) {
    return `${album.artists[0] || ""} ${album.title}`.trim();
  }

  // ---------------------------------------------------------------------------
  // Library index (every album or film, cached for list and grid pages)
  // ---------------------------------------------------------------------------
  // Last.fm names albums and artists in its addresses: spaces as "+", other characters encoded.
  const lastfmPart = (text) => encodeURIComponent(text).replace(/%20/g, "+");
  const lastfm = {
    configured: (s) => s.lastfmLink !== "off" && !/(^|\.)last\.fm$/.test(location.hostname),
    test: () => reach("https://www.last.fm/"),
    link: (s, item) => `https://www.last.fm/music/${lastfmPart(item.artists[0])}${item.title ? `/${lastfmPart(item.title)}` : ""}`,
  };

  const SERVERS = { n: navidrome, p: plex, j: jellyfin, s: spotify, w: tidal, a: apple, z: deezerLibrary, r: radarr, o: sonarr, d: deemix, t: tidarr, k: slskd, c: bandcamp, f: lastfm, l: letterboxd };
  const SERVER_NAMES = { n: "Navidrome", p: "Plex", j: "Jellyfin", s: "Spotify", w: "Tidal", a: "Apple Music", z: "Deezer", r: "Radarr", o: "Sonarr", d: "Deemix", t: "Tidarr", k: "slskd", c: "Bandcamp", f: "Last.fm", l: "Letterboxd" };
  const INDEX_SOURCES = {
    music: [["n", navidrome], ["p", plex], ["j", jellyfin], ["s", spotify], ["w", tidal], ["a", apple], ["z", deezerLibrary]],
    films: [["p", plex], ["j", jellyfin]],
    videos: [["p", plex], ["j", jellyfin]],
  };
  const INDEX_METHODS = { music: "indexAlbums", films: "indexFilms", videos: "indexVideos" };

  function matchKey(text) {
    return String(text || "")
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/&|\band\b/g, " ")
      .replace(/^\s*the\s+/, "")
      .replace(/[^\p{L}\p{N}]/gu, "");
  }

  // Names made only of symbols ("÷", "×", "!!!") have no letters to compare, so they keep their symbols.
  function symbolKey(text) {
    const raw = String(text || "").normalize("NFKC").replace(/\s+/g, "").toLowerCase();
    return matchKey(text) || (raw && `~${raw}`);
  }

  function albumKeys(artist, title) {
    return titleKeys(artist, title).map((key) => `${symbolKey(artist)}|${key}`);
  }

  function filmKey(title, year) {
    return `${matchKey(title)}|${year}`;
  }

  function artistVariants(album) {
    const names = [album.artist, ...(album.artists || [])].filter(Boolean);
    for (const name of [...names]) names.push(...name.split(/\s*(?:,|;|\/|&|\bfeat\.?|\bft\.?|\bwith\b)\s*/i));
    // A disambiguation suffix ("Ugly (UK)") that sites leave off.
    for (const name of [...names]) names.push(name.replace(/\s*\([^)]*\)\s*$/, ""));
    return [...new Set(names.map((n) => n.trim()).filter(Boolean))];
  }

  // An artist is in a library that has an album credited to them, or in Spotify, Tidal, Apple Music or Deezer one you follow. Artists are
  // grouped across services by name, and on Spotify, Tidal, Apple Music and Deezer by artist ID. Joined credits ("A & B") stay whole, so a duo never counts as one
  // of its members. Navidrome's MusicBrainz IDs tell artists of the same name apart.
  const STREAM_PREFIXES = { s: "spotify", w: "tidal", a: "apple", z: "deezer" };

  function buildArtists(listed, records) {
    const list = [];
    const entries = Object.create(null);
    const add = (code, { id, name, mbid }) => {
      const key = symbolKey(name);
      if (!id || !key || /^various(?:artists)?$/.test(key)) return null;
      const idKey = STREAM_PREFIXES[code] ? `${STREAM_PREFIXES[code]}:${id}` : "";
      const at = entries[idKey] ?? entries[key] ?? list.push({ _: name, c: {} }) - 1;
      entries[key] ??= at;
      if (idKey) entries[idKey] = at;
      const artist = list[at];
      artist[code] ||= id;
      if (mbid) {
        (artist.m ||= {})[mbid] = id;
        entries[`mb:${mbid}`] = at;
      }
      return artist;
    };
    for (const [code, artists] of listed) for (const artist of artists) add(code, artist);
    for (const { code, credits } of records) {
      for (const artist of new Set((credits || []).map((credit) => add(code, credit)))) {
        if (artist) artist.c[code] = (artist.c[code] || 0) + 1;
      }
    }
    // A disambiguation suffix ("Ugly (UK)") that sites leave off.
    list.forEach((artist, at) => {
      const key = symbolKey(artist._.replace(/\s*\([^)]*\)\s*$/, ""));
      if (key) entries[key] ??= at;
    });
    return { list, entries };
  }

  function indexSignature(s, kind) {
    return JSON.stringify(INDEX_SOURCES[kind].filter(([, server]) => server.configured(s)).map(([code]) => code).concat(INDEX_VERSION, s.navidromeUrl, s.navidromeUser, s.navidromePassword, s.plexUrl, s.plexToken, s.jellyfinUrl, s.jellyfinApiKey, s.jellyfinUser, s.spicetifyLibraryUrl, s.tidalLibraryUrl, s.appleLibraryUrl, s.deezerLibraryUrl));
  }

  function filmIdKeys(film) {
    return [film.tmdb && `tmdb:${film.type}:${film.tmdb}`, film.imdb && `imdb:${film.imdb}`, film.tvdb && `tvdb:${film.type}:${film.tvdb}`].filter(Boolean);
  }

  function recordKeys(kind, item) {
    if (kind === "videos") return [`youtube:${item.video}`];
    if (kind === "films") {
      const titles = [...new Set(item.titles.filter(Boolean))];
      const byYear = item.year ? titles.map((title) => filmKey(title, item.year)) : [];
      return [...byYear, ...filmIdKeys(item)];
    }
    const keys = artistVariants(item).flatMap((artist) => albumKeys(artist, item.title));
    const ids = [item.releaseId, item.groupId].filter(Boolean).map((id) => `mb:${id}`);
    return [...new Set([...keys, ...ids, ...streamKeys(item)])];
  }

  // Album IDs on Spotify, Tidal, Apple Music and Deezer, as index keys.
  function streamKeys({ spotifyIds = [], tidalIds = [], appleIds = [], deezerIds = [] }) {
    return [...spotifyIds.map((id) => `spotify:${id}`), ...tidalIds.map((id) => `tidal:${id}`), ...appleIds.map((id) => `apple:${id}`), ...deezerIds.map((id) => `deezer:${id}`)];
  }

  // The group holding the album saved on Spotify, Tidal, Apple Music or Deezer under one of these IDs, and how it matched.
  function lookupStreaming(index, { spotifyIds = [], tidalIds = [], appleIds = [], deezerIds = [] }) {
    const bySpotify = lookupGroup(index, spotifyIds.map((id) => `spotify:${id}`));
    if (bySpotify) return { group: bySpotify, how: "Spotify album ID" };
    const byTidal = lookupGroup(index, tidalIds.map((id) => `tidal:${id}`));
    if (byTidal) return { group: byTidal, how: "Tidal album ID" };
    const byApple = lookupGroup(index, appleIds.map((id) => `apple:${id}`));
    if (byApple) return { group: byApple, how: "Apple Music album ID" };
    const byDeezer = lookupGroup(index, deezerIds.filter(Boolean).map((id) => `deezer:${id}`));
    return { group: byDeezer, how: byDeezer ? "Deezer album ID" : "" };
  }

  function recordLabel(kind, item) {
    if (kind === "music") return `${item.artist || "Unknown artist"} — ${item.title}`;
    return `${item.titles[0]}${item.year ? ` (${item.year})` : ""}`;
  }

  // A cheap marker per service that changes when something is added (or, for films and videos, watched), so new media
  // and watched marks show up before the index expires.
  const LATEST = {
    n: async (s) => (await navidrome.call(s, "getAlbumList2", { type: "newest", size: "1" })).albumList2?.album?.[0]?.id,
    p: async (s, kind) => {
      const newest = "X-Plex-Container-Start=0&X-Plex-Container-Size=1";
      const first = (data) => data?.MediaContainer?.Metadata?.[0];
      const sections = (await Promise.all((kind === "music" ? ["artist"] : ["movie", "show"]).map((type) => plex.sections(s, type)))).flat();
      const added = await Promise.all(sections.map((key) => plex.get(s, `/library/sections/${key}/all?${kind === "music" ? "type=9&" : ""}sort=addedAt:desc&${newest}`)));
      const addedKeys = added.map((data) => first(data)?.ratingKey || "").join(",");
      if (kind === "music") return addedKeys;
      const viewed = await Promise.all(sections.map((key) => plex.get(s, `/status/sessions/history/all?librarySectionID=${key}&sort=viewedAt:desc&${newest}`).catch(() => null)));
      return `${addedKeys}|${viewed.map((data) => first(data)?.viewedAt || "").join(",")}`;
    },
    j: async (s, kind) => {
      const added = (await jellyfin.items(s, { SortBy: "DateCreated", SortOrder: "Descending", Limit: "1", IncludeItemTypes: kind === "music" ? "MusicAlbum" : "Movie,Series" }))[0]?.Id;
      if (kind === "music") return added;
      const played = (await jellyfin.items(s, { SortBy: "DatePlayed", SortOrder: "Descending", Limit: "1", Filters: "IsPlayed", IncludeItemTypes: "Movie,Episode", ...(await jellyfin.userData(s)) }).catch(() => []))[0];
      return `${added}|${played?.UserData?.LastPlayedDate || ""}`;
    },
    s: (s) => spotify.latest(s),
    w: (s) => tidal.latest(s),
    a: (s) => apple.latest(s),
    z: (s) => deezerLibrary.latest(s),
  };

  async function latestMarkers(s, kind) {
    const sources = INDEX_SOURCES[kind].filter(([, server]) => server.configured(s));
    const values = await Promise.all(sources.map(([code]) => LATEST[code](s, kind).catch(() => null)));
    return Object.fromEntries(sources.map(([code], i) => [code, values[i] ?? null]));
  }

  // Groups each album's copies across services, so a match on any service's naming shows every service.
  // Copies are grouped by a shared artist and title, a shared MusicBrainz, TMDB or IMDb ID, or a title that only one album has
  // on each service, when one of them is credited to "Various Artists" or they share an artist.
  function sharedCredit(a, b) {
    const open = (record) => !record.artists.length || record.artists.some((artist) => /^various(?:artists)?$/.test(artist));
    return open(a) || open(b) || a.artists.some((artist) => b.artists.includes(artist));
  }

  async function buildIndex(s, kind) {
    const sources = INDEX_SOURCES[kind].filter(([, server]) => server.configured(s));
    const [results, listed, markers] = await Promise.all([
      Promise.allSettled(sources.map(([, server]) => server[INDEX_METHODS[kind]](s))),
      Promise.all(sources.filter(([, server]) => kind === "music" && server.indexArtists).map(async ([code, server]) => [code, await server.indexArtists(s).catch(() => [])])),
      latestMarkers(s, kind),
    ]);
    const errors = {};
    const records = [];
    results.forEach((result, i) => {
      const code = sources[i][0];
      if (result.status === "rejected") {
        errors[code] = result.reason.message;
        return;
      }
      for (const item of result.value) {
        const music = kind === "music";
        records.push({
          code,
          id: item.id,
          keys: recordKeys(kind, item),
          ids: [item.releaseId, item.groupId].filter(Boolean),
          title: music ? matchKey(normalizeTitle(item.title)) : "",
          name: music ? normalizeTitle(item.title, true) : "",
          original: music ? item.title : "",
          release: (music && code !== "p" && item.releaseId) || "",
          artists: music ? [...new Set(artistVariants(item).map(matchKey))] : [],
          credits: item.credits,
          label: recordLabel(kind, item),
          watched: !!item.watched,
        });
      }
    });

    const parent = records.map((_, i) => i);
    const find = (i) => {
      while (parent[i] !== i) i = parent[i] = parent[parent[i]];
      return i;
    };
    const linkBy = (keysOf) => {
      const first = new Map();
      records.forEach((record, i) => {
        for (const key of keysOf(record)) {
          if (first.has(key)) parent[find(i)] = find(first.get(key));
          else first.set(key, i);
        }
      });
    };
    linkBy((record) => record.keys);
    linkBy((record) => record.ids);
    const byTitle = new Map();
    records.forEach((record, i) => {
      if (record.title.length < 6) return;
      if (!byTitle.has(record.title)) byTitle.set(record.title, []);
      byTitle.get(record.title).push(i);
    });
    for (const list of byTitle.values()) {
      const codes = list.map((i) => records[i].code);
      if (list.length < 2 || new Set(codes).size !== codes.length) continue;
      list.forEach((i, position) => {
        for (const j of list.slice(position + 1)) if (sharedCredit(records[i], records[j])) parent[find(j)] = find(i);
      });
    }

    const groups = [];
    const groupOf = new Map();
    const entries = {};
    const titlesByArtist = {};
    records.forEach((record, i) => {
      const root = find(i);
      if (!groupOf.has(root)) {
        groupOf.set(root, groups.length);
        groups.push({ _: record.label });
      }
      const group = groupOf.get(root);
      if (!groups[group][record.code]) {
        groups[group][record.code] = record.id;
        if (record.original) (groups[group].v ||= {})[record.code] = record.original;
        if (record.release) (groups[group].r ||= {})[record.code] = record.release;
      }
      if (record.watched) groups[group].w = 1;
      for (const key of record.keys) {
        if (!(key in entries)) entries[key] = group;
      }
      for (const artist of record.artists) {
        if (!Object.hasOwn(titlesByArtist, artist)) titlesByArtist[artist] = [];
        if (!titlesByArtist[artist].some(([name, g]) => name === record.name && g === group)) titlesByArtist[artist].push([record.name, group]);
      }
    });
    const sig = indexSignature(s, kind);
    gm.set(`indexChecked:${kind}`, Date.now());
    for (const [code, message] of Object.entries(errors)) console.warn(`[Library Badges] ${SERVER_NAMES[code]} index failed: ${message}`);
    // A service that had data and can't be reached right now doesn't wipe it: the last good index stays until a rebuild works.
    const previous = gm.get(`index:${kind}`, null);
    if (previous?.sig === sig && Object.keys(errors).some((code) => !previous.errors?.[code])) return { ...previous, errors };
    const index = { sig, builtAt: Date.now(), entries, groups, titlesByArtist, markers, errors };
    if (kind === "music") index.artists = buildArtists(listed.filter(([code]) => !errors[code]), records);
    gm.set(`index:${kind}`, index);
    return index;
  }

  // Returns a cached index right away when there is one. At most every 15 minutes, across all tabs, it is rebuilt in the
  // background if it expired or a service failed last time, or if a quick check shows something new in a library.
  const indexCache = new Map();
  const indexPending = new Map();

  async function loadIndex(s, kind, onRebuilt) {
    const sig = indexSignature(s, kind);
    const cached = indexCache.get(kind);
    const stored = cached?.sig === sig ? cached.index : gm.get(`index:${kind}`, null);
    if (!stored || stored.sig !== sig) {
      let pending = indexPending.get(kind);
      if (!pending || pending.sig !== sig) {
        const promise = buildIndex(s, kind).then((built) => {
          indexCache.set(kind, { sig, index: built });
          return built;
        }).finally(() => {
          if (indexPending.get(kind)?.promise === promise) indexPending.delete(kind);
        });
        pending = { sig, promise };
        indexPending.set(kind, pending);
      }
      return pending.promise;
    }
    if (cached?.sig !== sig) indexCache.set(kind, { sig, index: stored });
    if (Date.now() - gm.get(`indexChecked:${kind}`, 0) <= FRESHNESS_CHECK) return stored;
    gm.set(`indexChecked:${kind}`, Date.now());
    const rebuild = () => buildIndex(s, kind).then((built) => {
      indexCache.set(kind, { sig: built.sig, index: built });
      onRebuilt?.(built);
    }, () => {});
    if (Date.now() - stored.builtAt > INDEX_TTL || Object.keys(stored.errors || {}).length) {
      rebuild();
    } else {
      latestMarkers(s, kind).then((markers) => {
        if (Object.entries(markers).some(([code, value]) => value !== null && value !== stored.markers?.[code])) rebuild();
      });
    }
    return stored;
  }

  function clearIndexes() {
    indexCache.clear();
    Promise.all(["index:music", "index:films", "index:videos"].map((key) => gm.set(key, null))).then(() => location.reload());
  }

  // ---------------------------------------------------------------------------
  // Links into each service
  // ---------------------------------------------------------------------------
  function appleStorefront(s) {
    return /^[a-z]{2}$/i.test(s.appleStorefront || "") ? s.appleStorefront.toLowerCase() : "us";
  }

  function makeHrefs(s, machine) {
    const storefront = appleStorefront(s);
    return {
      n: (id) => navidrome.link(s, { id }),
      p: (id) => plexHref(machine, id),
      j: (id) => jellyfin.link(s, { id }),
      s: (id) => `https://open.spotify.com/album/${id}`,
      w: (id) => `https://tidal.com/album/${id}`,
      a: (id) => `https://music.apple.com/${storefront}/album/${id}`,
      z: (id) => `https://www.deezer.com/album/${id}`,
      artist: {
        n: (id) => navidrome.artistLink(s, id),
        p: (id) => plexHref(machine, id),
        j: (id) => jellyfin.link(s, { id }),
        s: (id) => `https://open.spotify.com/artist/${id}`,
        w: (id) => `https://tidal.com/artist/${id}`,
        a: (id) => `https://music.apple.com/${storefront}/artist/${id}`,
        z: (id) => `https://www.deezer.com/artist/${id}`,
      },
    };
  }

  // Search pages, for when an item isn't matched but might still be there under another name.
  const SEARCH = {
    n: (s, query) => `${s.navidromeUrl}/app/#/album/all?filter=${encodeURIComponent(JSON.stringify({ name: query }))}`,
    p: (s, query) => `https://app.plex.tv/desktop/#!/search?query=${encodeURIComponent(query)}`,
    j: (s, query) => `${s.jellyfinUrl}/web/#/search?query=${encodeURIComponent(query)}`,
    s: (s, query) => `https://open.spotify.com/search/${encodeURIComponent(query)}/albums`,
    w: (s, query) => `https://tidal.com/search/albums?q=${encodeURIComponent(query)}`,
    a: (s, query) => `https://music.apple.com/${appleStorefront(s)}/search?term=${encodeURIComponent(query)}`,
    z: (s, query) => `https://www.deezer.com/search/${encodeURIComponent(query)}/album`,
  };
  const ARTIST_SEARCH = {
    ...SEARCH,
    n: (s, query) => `${s.navidromeUrl}/app/#/artist?filter=${encodeURIComponent(JSON.stringify({ name: query }))}`,
    s: (s, query) => `https://open.spotify.com/search/${encodeURIComponent(query)}/artists`,
    w: (s, query) => `https://tidal.com/search/artists?q=${encodeURIComponent(query)}`,
    a: (s, query) => `https://music.apple.com/${appleStorefront(s)}/search?term=${encodeURIComponent(query)}`,
    z: (s, query) => `https://www.deezer.com/search/${encodeURIComponent(query)}/artist`,
  };

  function formatSize(bytes) {
    if (!bytes) return "";
    return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`;
  }

  // ---------------------------------------------------------------------------
  // Markers on list and grid pages
  // ---------------------------------------------------------------------------
  const MARK_STYLE = `
    .lbm, .lbm-pill { display: inline-flex !important; align-items: center; gap: 4px; margin: 0 0 0 6px !important; padding: 3px 4px !important; border-radius: 4px;
      width: max-content !important; align-self: flex-start;
      background: rgba(12, 13, 18, 0.85) !important; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.45); vertical-align: calc(var(--lbm-text, 1em) * 0.36 - 7px); line-height: 0;
      pointer-events: auto !important; }
    .lbm a { position: relative; display: inline-flex !important; line-height: 0; border: none !important; text-decoration: none !important; }
    .lbm svg { width: 14px !important; height: 14px !important; display: block; }
    .lbm a:focus-visible { outline: 2px solid #10b981 !important; outline-offset: 1px; border-radius: 3px; }
    .lbm a:hover { filter: brightness(1.3); }
    .lbm.lbm-poster { position: absolute !important; z-index: 5; margin: 4px 0 0 4px !important; }
    :is(.cover-art, .grid-items-cover-image-image) > .lbm.lbm-poster { z-index: 20; }
    .grid-items-item-main-text:has(.lbm) { width: auto !important; max-width: none !important; }
    .grid-items-item-main-text > a:has(+ .lbm) { display: inline !important; }
    :is(.chakra-aspect-ratio, [data-testid="album_top_result_cover"]) > .lbm.lbm-poster { inset: 0 auto auto 0; height: auto; overflow: visible; }
    ytd-thumbnail > .lbm.lbm-poster, yt-thumbnail-view-model > .lbm.lbm-poster { top: 0; left: 0; }
    .lbm-have { display: contents; }
    .lbm-sep { width: 1px; height: 12px; background: #6b7280; }
    .lbm-get { color: #d1d5db !important; font: 700 12px/14px system-ui, -apple-system, "Segoe UI", sans-serif !important; }
    .lbm.lbm-missing { vertical-align: calc(var(--lbm-text, 1em) * 0.36 - 4.5px); opacity: 0.75; transition: opacity 0.12s; }
    .lbm.lbm-missing:hover, :hover > .lbm.lbm-missing, .lbm.lbm-missing:focus-within { opacity: 1; }
    @media (hover: none) { .lbm.lbm-missing { opacity: 1; } }
    .lbm.lbm-arr { border: 1px dashed #6b7280; }
    .lbm-progress { color: #fbbf24; font: 700 10px/14px system-ui, -apple-system, "Segoe UI", sans-serif; }
    .lbm-watched { color: #10b981; font: 700 11px/14px system-ui, -apple-system, "Segoe UI", sans-serif; }
    .lbm-dimmed img { opacity: 0.3 !important; transition: opacity 0.15s; }
    .lbm-dimmed:hover img { opacity: 1 !important; }
    .lbm.lbm-unmonitored { opacity: 0.55; }
    .lbm-get a { align-items: center; gap: 3px; color: inherit !important; line-height: 14px !important; }
    .lbm-row :is(.lbm-pill, .lbm:not(.lbm-artist)) { padding: 1px 3px !important; box-shadow: none; }
    .lbm-slot ~ .lbm { align-self: center; }
    .lbm.lbm-artist { display: inline !important; margin: 0 !important; padding: 0 !important; background: none !important; box-shadow: none; vertical-align: baseline; word-spacing: 3px; }
    .lbm.lbm-artist.lbm-boxed { display: flex !important; align-self: center; margin-left: 6px !important; }
    .lbm-artist > .lbm-pill { margin: 0 !important; }
    :is([data-testid="tracklist-row"], .main-trackList-trackListRow) :is(.lbm-pill, .lbm-line > .lbm) { padding: 1px 3px !important; box-shadow: none; }
    [data-test="grid-item-detail-text-title-artist"]:has(+ .lbm)::after { content: none !important; }
    [data-test="grid-item-detail-text-title-artist"] + .lbm:has(~ a)::after { content: ","; margin-right: 0.5ch; }
    .rl-card-artist + .lbm.lbm-artist.lbm-boxed { flex: none; margin: 0 auto 0 0 !important; }
    .lbm-label:has(> .lbm) { font-size: 0 !important; margin-top: 4px; text-decoration: none !important; }
    .lbm-label > .lbm.lbm-artist { word-spacing: 0; }
    :is(.album-artist, .list-artist):has(> .lbm) { white-space: normal !important; text-overflow: clip !important; }
    .lbm-flow:has(> .lbm) { display: block !important; white-space: normal !important; -webkit-line-clamp: none !important; }
    .lbm-flow:has(> .lbm) > :not(.lbm) { display: inline !important; }
    .lbm-wide { max-width: none !important; }
    .lbm-line:has(> .lbm) { display: flex !important; align-items: center; }
    .lbm-line > * { min-width: 0; }
    .lbm-line > .lbm { flex: none; align-self: center; order: 9; }
    .lbm.lbm-maybe { border: 1px dashed #fbbf24; }
    .lbm .lbm-maybe-link { align-items: center; gap: 2px; color: #fbbf24 !important; font: 700 11px/14px system-ui, -apple-system, "Segoe UI", sans-serif; }
    .lbm-flash { outline: 3px solid #10b981 !important; outline-offset: 3px; border-radius: 6px; animation: lbm-flash 2.2s ease-out forwards; }
    @keyframes lbm-flash { 0%, 15%, 30% { outline-color: #10b981; } 8%, 23% { outline-color: rgba(16, 185, 129, 0.2); } 100% { outline-color: transparent; } }
    .lbm-small-cover > .lbm.lbm-poster { gap: 1px; padding: 2px !important; margin: 2px 0 0 2px !important; }
    .lbm-small-cover > .lbm.lbm-poster { flex-wrap: wrap; width: auto !important; max-width: 29px; }
    .lbm-small-cover .lbm-sep { display: none; }
    .lbm-small-cover .lbm-get a { line-height: 12px !important; }
    .lbm-small-cover .lbm.lbm-poster svg { width: 12px !important; height: 12px !important; }
    .collection-item-art-container > .bc-checkbox { position: absolute !important; inset: auto auto 8px 8px !important; margin: 0 !important; }
    .release_navigation_links:has(> .prev_link > .lbm, > .next_link > .lbm) { overflow: visible; }
    .release_navigation_links .prev_link:has(> .lbm), .release_navigation_links .next_link:has(> .lbm) {
      display: flex; align-items: center; min-width: 0; overflow: visible;
    }
    .release_navigation_links .next_link:has(> .lbm) { justify-content: flex-end; }
    .release_navigation_links .prev_link:has(> .lbm) > a, .release_navigation_links .next_link:has(> .lbm) > a {
      min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    }
    .release_navigation_links .lbm { flex: none; align-self: center; }
  `;

  function outLink(href, label) {
    const link = document.createElement("a");
    if (href) {
      link.href = href;
      link.target = "_blank";
      link.rel = "noopener";
    }
    if (label) link.setAttribute("aria-label", label);
    return link;
  }

  // Self-hosted libraries hold the same collection, so Navidrome, Plex and Jellyfin share one icon on strips and rows
  // while hover cards still list every server individually.
  const LOCAL_CODES = new Set(["n", "p", "j"]);

  function collapseLocal(items, codeOf) {
    let seen = false;
    return items.filter((item) => {
      if (!LOCAL_CODES.has(codeOf(item))) return true;
      if (seen) return false;
      seen = true;
      return true;
    });
  }

  // One strip per item: the libraries that have it, then, after a line, what gets it (a possible Navidrome match, Radarr
  // or Sonarr when it's on its way, or the ↓ of the default downloader). Its hover card lists everything else.
  function createStrip(info, poster) {
    const { owned, hrefs, how, note, download } = info;
    const s = info.settings || tally.settings;
    const { arr, possible } = download || {};
    const [get] = download && !arr ? downloadLinks(s, download) : [];
    if (!owned && !arr && !possible && !get) return null;
    const marker = document.createElement("span");
    const names = ["lbm"];
    if (poster) names.push("lbm-poster");
    if (arr || get) names.push("lbm-get");
    if (arr) names.push("lbm-arr", ...(arr[2] ? [] : ["lbm-unmonitored"]));
    else if (possible && !owned) names.push("lbm-maybe");
    else if (!owned) names.push("lbm-missing");
    marker.className = names.join(" ");
    if (owned) {
      const have = document.createElement("span");
      have.className = "lbm-have";
      const entries = Object.entries(owned);
      const localNames = entries.filter(([code]) => LOCAL_CODES.has(code)).map(([code]) => SERVER_NAMES[code]);
      for (const [code, id] of collapseLocal(entries, ([c]) => c)) {
        const albums = note?.albums ? artistNote(note.albums, code) : "";
        const servers = LOCAL_CODES.has(code) && localNames.length > 1 ? localNames.join(", ") : SERVER_NAMES[code];
        const link = outLink(hrefs[code](id), `In ${servers} (${albums ? `${albums}, ` : ""}matched by ${how})`);
        link.append(iconSvg(code));
        have.append(link);
      }
      for (const [name, text] of [["lbm-progress", note?.progress], ["lbm-watched", note?.watched ? "✓" : ""]]) {
        if (!text) continue;
        const span = document.createElement("span");
        span.className = name;
        span.textContent = text;
        have.append(span);
      }
      marker.append(have);
    }
    const parts = [];
    if (arr) {
      const link = outLink(arrLink(s, arr), `In ${SERVER_NAMES[arr[0]]}, ${arrState(arr)}`);
      link.append(iconSvg(arr[0]));
      parts.push(link);
    }
    if (possible) {
      const link = outLink(tally.hrefs?.n?.(possible.n), `Not sure: Navidrome may have this as "${possible._}". Open it to check.`);
      link.className = "lbm-maybe-link";
      link.append(iconSvg("n"), "?");
      parts.push(link);
    }
    if (get) {
      const link = outLink(get.href, get.title);
      link.append("↓", iconSvg(get.code));
      if (get.code === "r" || get.code === "o") link.addEventListener("click", expireArrItems);
      parts.push(link);
    }
    for (const part of parts) {
      if (marker.childElementCount) {
        const sep = document.createElement("span");
        sep.className = "lbm-sep";
        marker.append(sep);
      }
      marker.append(part);
    }
    attachCard(marker, () => stripRows(info));
    return marker;
  }

  function stripRows(info) {
    const { owned, hrefs, how, note, download, artist } = info;
    const s = info.settings || tally.settings;
    const kind = artist ? "music" : info.kind || tally.kind;
    const item = download?.item;
    const possible = download?.possible;
    const rows = [];
    for (const [code, server] of INDEX_SOURCES[kind]) {
      if (owned?.[code]) {
        const detail = note?.albums ? artistNote(note.albums, code) : "";
        rows.push({ code, href: hrefs[code](owned[code]), detail, verb: "Open" });
      } else if (code === "n" && possible) {
        rows.push({ code, href: tally.hrefs?.n?.(possible.n), detail: possible._, verb: "Check", state: "maybe" });
      } else if (server.configured(s) && (item || artist)) {
        const query = artist || (kind !== "music" || code === "n" ? item.title : albumQuery({ ...item, artists: item.artists || [] }));
        rows.push({ code, href: (artist ? ARTIST_SEARCH : SEARCH)[code](s, query), verb: "Search", state: "missing" });
      }
    }
    const gets = [];
    if (item && s.displayGet !== "off") {
      const arr = kind === "films" ? download.arr || arrEntry(item) : null;
      if (arr) gets.push({ code: arr[0], href: arrLink(s, arr), detail: arrState(arr), verb: "Open" });
      else if (kind === "music" || (kind === "films" && !owned)) {
        for (const { code, href } of downloadLinks(s, { kind, item })) {
          gets.push({ code, href, verb: kind === "films" ? "Add" : code === "c" ? "Buy" : code === "k" ? "Search" : "Download" });
        }
      }
    }
    const foot = [note?.watched ? "Watched" : "", note?.progress ? `${note.progress} episodes (Sonarr)` : "", owned && how ? `Matched by ${how}` : ""].filter(Boolean).join(" · ");
    return { sections: [rows, gets], foot };
  }

  // ---------------------------------------------------------------------------
  // Hover card
  // ---------------------------------------------------------------------------
  const CARD_STYLE = `
    :host { all: initial; position: fixed; z-index: 2147483647; }
    .card { box-sizing: border-box; min-width: 200px; max-width: min(340px, calc(100vw - 16px)); padding: 6px; border-radius: 10px; background: #151821; border: 1px solid #374151;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.5); color: #e5e7eb; font: 500 13px/1.3 system-ui, -apple-system, "Segoe UI", sans-serif; letter-spacing: normal; text-align: left; }
    a { display: flex; align-items: center; gap: 9px; min-height: 32px; box-sizing: border-box; padding: 5px 8px; border-radius: 6px; color: inherit; text-decoration: none; }
    a[href]:hover { background: #283040; }
    a:focus-visible { outline: 2px solid #10b981; outline-offset: -2px; }
    svg { width: 16px; height: 16px; flex: none; }
    .name { flex: none; }
    .detail { min-width: 0; color: #9ca3af; font-size: 12px; overflow-wrap: anywhere; }
    .verb { flex: none; margin-left: auto; padding-left: 12px; color: #9ca3af; font-size: 12px; }
    .missing { color: #9ca3af; }
    .maybe .verb { color: #fbbf24; }
    .error .detail { color: #f87171; }
    hr { border: 0; border-top: 1px solid #2f3542; margin: 4px; }
    .foot { padding: 4px 8px; color: #9ca3af; font-size: 12px; }
  `;
  const card = { host: null, anchor: null, timer: null };

  function closeCard() {
    clearTimeout(card.timer);
    if (!card.anchor) return;
    card.anchor = null;
    card.host.remove();
    document.removeEventListener("pointerdown", cardOutside, true);
    document.removeEventListener("keydown", cardEscape, true);
    removeEventListener("scroll", closeCard, true);
    removeEventListener("resize", closeCard);
  }

  function cardOutside(event) {
    const path = event.composedPath();
    if (!path.includes(card.host) && !path.includes(card.anchor)) closeCard();
  }

  function cardEscape(event) {
    if (event.key !== "Escape") return;
    event.stopImmediatePropagation();
    const { anchor } = card;
    const inside = card.host.shadowRoot.activeElement;
    closeCard();
    if (inside) anchor.querySelector("a")?.focus();
  }

  function openCard(anchor, rowsOf) {
    closeCard();
    if (!anchor.isConnected) return;
    const { sections, foot } = rowsOf();
    const shown = sections.filter((rows) => rows.length);
    if (!shown.length) return;
    if (!card.host) {
      card.host = document.createElement("div");
      card.host.id = "library-badges-card";
      const style = document.createElement("style");
      style.textContent = CARD_STYLE;
      const box = document.createElement("div");
      box.className = "card";
      card.host.attachShadow({ mode: "open" }).append(style, box);
      card.host.addEventListener("pointerenter", () => clearTimeout(card.timer));
      card.host.addEventListener("pointerleave", (event) => {
        if (event.pointerType === "mouse") card.timer = setTimeout(closeCard, 200);
      });
      card.host.addEventListener("click", (event) => event.stopPropagation());
    }
    const box = card.host.shadowRoot.querySelector(".card");
    box.replaceChildren();
    shown.forEach((rows, i) => {
      if (i) box.append(document.createElement("hr"));
      for (const { code, href, detail, verb, state } of rows) {
        const row = outLink(href);
        row.className = state || "";
        const parts = [["name", SERVER_NAMES[code]], ["detail", detail], ["verb", href ? verb : ""]].filter(([, text]) => text).map(([name, text]) => {
          const span = document.createElement("span");
          span.className = name;
          span.textContent = text;
          return span;
        });
        row.append(iconSvg(code), ...parts);
        row.addEventListener("click", () => {
          if (code === "r" || code === "o") expireArrItems();
          closeCard();
        });
        box.append(row);
      }
    });
    if (foot) {
      const line = document.createElement("div");
      line.className = "foot";
      line.textContent = foot;
      box.append(line);
    }
    card.anchor = anchor;
    document.documentElement.append(card.host);
    const at = anchor.getBoundingClientRect();
    const { offsetWidth: width, offsetHeight: height } = card.host;
    const below = at.bottom + 4 + height <= innerHeight || at.top < height + 4;
    card.host.style.top = `${Math.max(4, below ? at.bottom + 4 : at.top - height - 4)}px`;
    card.host.style.left = `${Math.max(4, Math.min(at.left, innerWidth - width - 4))}px`;
    document.addEventListener("pointerdown", cardOutside, true);
    document.addEventListener("keydown", cardEscape, true);
    addEventListener("scroll", closeCard, true);
    addEventListener("resize", closeCard);
  }

  // A mouse resting on a mark opens its card, as does a first tap; the arrow down key opens it and moves into it.
  function attachCard(anchor, rowsOf) {
    let touch = false;
    anchor.addEventListener("pointerenter", (event) => {
      if (event.pointerType !== "mouse") return;
      clearTimeout(card.timer);
      if (card.anchor !== anchor) card.timer = setTimeout(() => openCard(anchor, rowsOf), 250);
    });
    anchor.addEventListener("pointerleave", (event) => {
      if (event.pointerType !== "mouse") return;
      clearTimeout(card.timer);
      card.timer = setTimeout(closeCard, 200);
    });
    anchor.addEventListener("pointerdown", (event) => (touch = event.pointerType !== "mouse"), true);
    anchor.addEventListener("click", (event) => {
      if (!touch) return closeCard();
      touch = false;
      event.preventDefault();
      event.stopPropagation();
      if (card.anchor === anchor) closeCard();
      else openCard(anchor, rowsOf);
    }, true);
    anchor.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowDown") return;
      event.preventDefault();
      event.stopPropagation();
      openCard(anchor, rowsOf);
      if (card.anchor === anchor) card.host.shadowRoot.querySelector("a[href]")?.focus();
    });
  }

  // Watched state from the index, and for an incomplete show Sonarr knows, the episodes you have of those aired.
  function ownedNote(kind, group, item) {
    if (kind !== "films" && kind !== "videos") return null;
    const sonarrEntry = kind === "films" && item ? arrEntry({ ...item, type: item.type || "tv" }) : null;
    const [code, , , have, total] = sonarrEntry || [];
    return { watched: !!group?.w, progress: code === "o" && total > have ? `${have}/${total}` : "" };
  }

  function orderedOwned(entry, kind) {
    const owned = {};
    for (const [code] of INDEX_SOURCES[kind]) if (entry?.[code]) owned[code] = entry[code];
    return Object.keys(owned).length ? owned : null;
  }

  function slugText(slug) {
    let text = slug;
    try {
      text = decodeURIComponent(slug);
    } catch {
      text = slug;
    }
    return text.replace(/[-_]+/g, " ");
  }

  function lookupGroup(index, keys) {
    for (const key of keys) if (key in index.entries) return index.groups[index.entries[key]];
    return null;
  }

  // Names a site might give an artist: with a localized name in brackets ("宇多田ヒカル [Hikaru Utada]"), a
  // disambiguation suffix, or the family name first.
  function artistNames(name) {
    const names = [name, name.replace(/\s*[([][^)\]]*[)\]]\s*$/, ""), name.match(/\[([^\]]+)\]\s*$/)?.[1] || ""].map((n) => n.trim()).filter(Boolean);
    for (const full of [...names]) {
      const words = full.split(/\s+/);
      if (words.length === 2 && matchKey(words[0]) && matchKey(words[1])) names.push(`${words[1]} ${words[0]}`);
    }
    return [...new Set(names)];
  }

  // Finds { artist, how } by Spotify, Tidal, Apple Music, Deezer or MusicBrainz ID, then by name. A name match whose MusicBrainz IDs are all for
  // someone else comes back as unsure.
  function lookupArtist(index, { name, spotifyId, tidalId, appleId, deezerId, mbid }) {
    const { list, entries } = index.artists;
    const at = (key) => (Object.hasOwn(entries, key) ? list[entries[key]] : null);
    const byMbid = mbid && at(`mb:${mbid}`);
    if (byMbid) return { artist: { ...byMbid, n: byMbid.m[mbid] }, how: "MusicBrainz ID" };
    const bySpotify = spotifyId && at(`spotify:${spotifyId}`);
    if (bySpotify) return { artist: { ...bySpotify, s: spotifyId }, how: "Spotify artist ID" };
    const byTidal = tidalId && at(`tidal:${tidalId}`);
    if (byTidal) return { artist: { ...byTidal, w: tidalId }, how: "Tidal artist ID" };
    const byApple = appleId && at(`apple:${appleId}`);
    if (byApple) return { artist: { ...byApple, a: appleId }, how: "Apple Music artist ID" };
    const byDeezer = deezerId && at(`deezer:${deezerId}`);
    if (byDeezer) return { artist: { ...byDeezer, z: deezerId }, how: "Deezer artist ID" };
    for (const option of artistNames(name || "")) {
      const artist = at(symbolKey(option));
      // An ID that didn't match means the service's artist of that name is someone else.
      if (artist) return { artist: { ...artist, ...(spotifyId && { s: undefined }), ...(tidalId && { w: undefined }), ...(appleId && { a: undefined }), ...(deezerId && { z: undefined }) }, how: "name", unsure: !!(mbid && artist.m) };
    }
    return null;
  }

  function artistNote(counts, code) {
    return counts[code] ? plural(counts[code], "album") : code === "s" || code === "w" || code === "a" ? "followed" : "";
  }

  // An ID match finds the copy that carries the ID (an album saved on Spotify, a release tagged with a MusicBrainz ID),
  // which the index may not have grouped with a Navidrome copy credited or titled differently, so the artist and title
  // match fills in what it's missing.
  function addTitleMatch(byId, byTitle) {
    return byId && byTitle && byId !== byTitle && !byId.n ? { ...byTitle, ...byId } : byId || byTitle;
  }

  const COMPANION_ONLY = /^(?:the\s+)?(?:remix(?:es|ed)?|instrumentals?|a\s*cappellas?|acapellas?|live\b.*|demos?)(?:\s+(?:album|version|edition|mix(?:es)?))?$|^(?:(?:part|pt|vol|volume|disc|book|chapter)\s+)?(?:\d+|[ivx]+)(?:\s.*)?$/;

  // Matches by artist and title. When no title matches exactly, a library album by the same artist whose title
  // continues the release's title counts too, so "BRAT" finds a library copy of "Brat and it's completely different
  // but also still brat", but a separate remix, instrumental or numbered album never stands in for the original. A title of two
  // or more words also finds one the library's title ends with ("Louder, Please" and "A Little Louder, Please").
  function lookupAlbum(index, artists, titles, parts = true) {
    const exact = lookupGroup(index, artists.flatMap((artist) => titles.flatMap((title) => albumKeys(artist, title))));
    if (exact) return exact;
    for (const artist of artists) {
      const artistKey = matchKey(artist);
      const albums = index.titlesByArtist && Object.hasOwn(index.titlesByArtist, artistKey) ? index.titlesByArtist[artistKey] : [];
      for (const title of titles) {
        const name = normalizeTitle(title, true);
        if (name.length < 3) continue;
        const hits = albums.filter(([other]) => (other.startsWith(`${name} `) && !COMPANION_ONLY.test(other.slice(name.length + 1))) || (name.includes(" ") && other.endsWith(` ${name}`)));
        if (hits.length && hits.every(([, group]) => group === hits[0][1])) return index.groups[hits[0][1]];
      }
    }
    const variant = lookupNameVariant(index, artists, titles);
    if (variant || !parts) return variant;
    // A release that combines two ("Towards The End / Where To Find Me", "Folklore I & II") counts when you have either
    // part, and a Portuguese or Spanish "e" or "y" reads as "&" ("Samantha E Adrian" and "Samantha & Adrian").
    const alternatives = titles.flatMap((title) => {
      const pieces = title.split(/\s+[/&+]\s+/);
      const numbered = pieces.map((piece, i) => (i > 0 && /^(?:[ivx]+|\d+)$/i.test(piece) ? pieces[0].replace(/\s+(?:[ivx]+|\d+)$/i, ` ${piece}`) : piece));
      const conjunction = title.replace(/\s+[ey]\s+/gi, " & ");
      return [...(pieces.length > 1 ? numbered : []), ...(conjunction !== title ? [conjunction] : [])];
    }).filter((title) => title.length > 2);
    return alternatives.length ? lookupAlbum(index, artists, alternatives, false) : null;
  }

  // Sites name artists differently from the library: a full name ("Stella Katherine Cole", "Samia Finnerty") where the
  // library has a shorter one ("Stella Cole", "Samia"), or family name first ("Aoba Ichiko" for "Ichiko Aoba"). As a
  // last resort, the same title counts by a library artist named the page's first name alone, the first and last names
  // with middle names left out, or (for two names) the other way round. Compilations credited to "Various" match a
  // title only one album in the library has.
  const keysByTitle = new WeakMap();

  function titleIndex(index) {
    if (!keysByTitle.has(index)) {
      const byTitle = new Map();
      for (const [key, group] of Object.entries(index.entries)) {
        const split = key.indexOf("|");
        if (split < 1 || key.includes(":")) continue;
        const title = key.slice(split + 1);
        if (!byTitle.has(title)) byTitle.set(title, []);
        byTitle.get(title).push([key.slice(0, split), group]);
      }
      keysByTitle.set(index, byTitle);
    }
    return keysByTitle.get(index);
  }

  function lookupNameVariant(index, artists, titles) {
    const byTitle = titleIndex(index);
    for (const artist of artists) {
      const titleHits = (title) => titleKeys(artist, title).flatMap((key) => byTitle.get(key) || []);
      if (/^various(?:\s+artists)?$/i.test(artist.trim())) {
        for (const title of titles) {
          const groups = new Set(titleHits(title).map(([, group]) => group));
          if (groups.size === 1) return index.groups[[...groups][0]];
        }
        continue;
      }
      const words = artist.split(/\s+/).map(matchKey).filter(Boolean);
      if (words.length < 2 || words.length > 6) continue;
      const names = new Set([words[0]]);
      if (words.length === 2) names.add(`${words[1]}${words[0]}`);
      for (let mask = 0; mask < 1 << (words.length - 2); mask++) {
        const middle = words.slice(1, -1).filter((_, i) => mask & (1 << i));
        if (middle.length < words.length - 2) names.add([words[0], ...middle, words.at(-1)].join(""));
      }
      for (const title of titles) {
        const hit = titleHits(title).find(([name]) => names.has(name));
        if (hit) return index.groups[hit[1]];
      }
    }
    return null;
  }

  // An album the matching can't confirm but Navidrome probably has, shown as "not sure" rather than missing: the same
  // title credited to someone else (Spotify often credits a label, composer or band where the library has a person or
  // orchestra) when the title is long enough to be distinctive and only one Navidrome album has it, or one of the same
  // artist's Navidrome albums whose title the page's title only adds words to ("Vanities" for "Vanities (Extended)"),
  // or that adds words the matching treats as a different release ("YOU ASKED! (Instrumental Album)").
  function possibleAlbum(index, item) {
    const artists = (item.artists || []).filter(Boolean);
    const byTitle = titleIndex(index);
    for (const title of [item.title].filter(Boolean)) {
      const keys = new Set((artists.length ? artists : [""]).flatMap((artist) => titleKeys(artist, title)));
      const groups = new Set([...keys].filter((key) => key.length >= 12).flatMap((key) => (byTitle.get(key) || []).map(([, group]) => group)));
      const inNavidrome = [...groups].filter((group) => index.groups[group].n);
      if (inNavidrome.length === 1) return index.groups[inNavidrome[0]];
      const name = normalizeTitle(title, true);
      for (const artist of artists) {
        const artistKey = matchKey(artist);
        const albums = index.titlesByArtist && Object.hasOwn(index.titlesByArtist, artistKey) ? index.titlesByArtist[artistKey] : [];
        const hits = albums.filter(([other, group]) => index.groups[group].n && other.length >= 4 && name.length >= 4 && (name.startsWith(`${other} `) || other.startsWith(`${name} `)));
        if (hits.length && hits.every(([, group]) => group === hits[0][1])) return index.groups[hits[0][1]];
      }
    }
    return null;
  }

  function lookupRelease(index, artistSlug, titleSlug, text, extraArtists = []) {
    const title = slugText(titleSlug);
    // A number the page's title doesn't have only tells the link apart from another release's ("hello-1").
    const titles = /\d$/.test(text) ? [text, title] : [text, title, title.replace(/\s\d+$/, "")];
    return lookupAlbum(index, [slugText(artistSlug), ...extraArtists], titles);
  }

  // A film in the same year is a match; one a year off (release dates differ between sites) is only a candidate.
  function lookupFilm(index, title, year) {
    const exact = lookupGroup(index, [filmKey(title, year)]);
    if (exact) return { group: exact, exact: true };
    const near = lookupGroup(index, [filmKey(title, year - 1), filmKey(title, year + 1)]);
    return near ? { group: near, exact: false } : null;
  }

  // Album IDs per service from a RateYourMusic media-link block (release pages and chart rows), the default link first.
  function mediaIds(media, service) {
    let links = {};
    try {
      links = JSON.parse(media?.dataset.links || "{}");
    } catch {
      links = {};
    }
    return Object.entries(links[service] || {})
      .filter(([, v]) => isAlbum(v || {}))
      .sort(([, a], [, b]) => Number(!!b?.default) - Number(!!a?.default))
      .map(([id]) => id);
  }

  function appleMediaIds(media) {
    return mediaIds(media, "applemusic").map((id) => String(id).match(/(\d+)$/)?.[1] || id);
  }

  // Elements already scanned, with the item each was scanned for. Elements a page copies or reuses for another item
  // (YouTube, Bandcamp's discover page) are scanned again.
  let scanned = new WeakMap();
  let marked = new WeakSet();

  function alreadyScanned(el, key = "") {
    if (scanned.get(el) === key) return true;
    scanned.set(el, key);
    return false;
  }

  function linkUrl(link) {
    try {
      return new URL(link.href, location.href);
    } catch {
      return null;
    }
  }

  function isCurrentOrigin(url) {
    try {
      return !!url && new URL(url).origin === location.origin;
    } catch {
      return false;
    }
  }

  // On a downloader's own pages, its links would only point back at the page you're on.
  const DOWNLOADER_URLS = { d: "deemixUrl", t: "tidarrUrl", k: "slskdUrl" };
  function otherDownloaders(s, codes) {
    return codes.filter((code) => !isCurrentOrigin(s[DOWNLOADER_URLS[code]]));
  }

  // The chosen default comes first.
  function albumDownloaders(s) {
    const preferred = s.musicDownloader || "d";
    return otherDownloaders(s, configuredCodes(s, [["d", deemix], ["t", tidarr], ["k", slskd], ["c", bandcamp]])).sort((a, b) => (b === preferred) - (a === preferred));
  }

  // Counts the items on a list or grid page that are in a library, shown in the corner of the page. Clicking the
  // counter lists them, with the ones you have first; a name scrolls to the item on the page.
  const tally = { items: new Map(), host: null, open: false, tab: "items", filter: { items: "", artists: "" }, query: "", library: "", sort: "page", kind: "", hrefs: null, settings: null, version: 0, rendered: -1, countText: "" };
  let lastTallyVersion = -1;
  let lastTallyOpen = false;

  // An album is in your library once it's in Navidrome, where downloads land (any library while Navidrome isn't set
  // up); a film, show or video once any library has it.
  function inLibrary(owned) {
    return tally.kind === "music" && tally.settings && navidrome.configured(tally.settings) ? !!owned?.n : !!owned;
  }

  // An item Radarr or Sonarr has but doesn't monitor isn't coming, so it still counts as missing.
  function countItem(key, owned, { label = "", el = null, how = "", download = null, note = null, artist = false } = {}) {
    const state = artist ? (inLibrary(owned) ? "artist" : "otherArtist") : inLibrary(owned) ? "have" : download?.arr?.[2] ? "coming" : download?.possible ? "unsure" : "missing";
    tally.items.set(key, { owned, label: label || key, el, how, download, note, state, artist });
    tally.version++;
  }

  function resetTally() {
    tally.items.clear();
    tally.version++;
  }

  // Scrolls to an item and outlines it for a moment, so it's easy to spot among the others.
  function flashItem(el) {
    if (!el?.isConnected) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    el.classList.remove("lbm-flash");
    void el.offsetWidth;
    el.classList.add("lbm-flash");
    setTimeout(() => el.classList.remove("lbm-flash"), 2200);
  }

  function tallyRow(item) {
    const row = document.createElement("li");
    const name = document.createElement("button");
    name.type = "button";
    name.textContent = item.label;
    name.addEventListener("click", () => flashItem(item.el));
    row.append(name);
    if (tally.hrefs) {
      const { owned, how, note, download, artist, label } = item;
      const strip = createStrip({ owned, hrefs: artist ? tally.hrefs.artist : tally.hrefs, how, note, download, artist: artist ? label : "" }, false);
      if (strip) row.append(strip);
    }
    return row;
  }

  // Each tab lists its states in this order and opens on the first that has items.
  const TALLY_STATES = {
    items: [["missing", "Missing"], ["coming", "On the way"], ["unsure", "Not sure"], ["have", "Have"]],
    artists: [["otherArtist", "Missing"], ["artist", "Have"]],
  };
  const TALLY_NAMES = { music: "Albums", films: "Films and shows", videos: "Videos" };

  // The list narrows by tab, state, a search of the names, a library (in it or not) or watched state, and sorts by page order
  // or name. "Copy list" copies what's shown, one per line as the page names it.
  function tallyView() {
    const query = tally.query.trim().toLowerCase();
    const [negate, field] = tally.library.startsWith("!") ? [true, tally.library.slice(1)] : [false, tally.library];
    const matches = (item) => {
      if (query && !item.label.toLowerCase().includes(query)) return false;
      if (!field) return true;
      const has = field === "w" ? !!item.note?.watched : !!item.owned?.[field];
      return has !== negate;
    };
    const items = [...tally.items.values()].filter((item) => item.artist === (tally.tab === "artists") && matches(item));
    if (tally.sort === "name") items.sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: "base", numeric: true }));
    const states = TALLY_STATES[tally.tab];
    const counts = Object.fromEntries(states.map(([state]) => [state, items.filter((item) => item.state === state).length]));
    const filter = tally.filter[tally.tab] || states.find(([state]) => counts[state])?.[0] || "all";
    return { items, states, counts, filter, shown: filter === "all" ? items : items.filter((item) => item.state === filter) };
  }

  function tallyOptions(select, options, value) {
    select.replaceChildren(...options.map(([optionValue, text]) => new Option(text, optionValue, false, optionValue === value)));
  }

  async function copyList(button) {
    const text = tallyView().shown.map((item) => item.label).join("\n");
    try {
      await navigator.clipboard.writeText(text);
      button.textContent = "Copied";
    } catch {
      prompt("Copy the list:", text);
    }
    setTimeout(() => (button.textContent = `Copy ${tallyView().shown.length}`), 1500);
  }

  // The panel's controls are built once and kept, so typing isn't interrupted as the page adds items.
  function buildTallyPanel(panel) {
    setHtml(panel, `<div class="tabs"><button type="button" class="tab" data-tab="items"></button><button type="button" class="tab" data-tab="artists"></button><button type="button" class="gear" title="Library Badges settings" aria-label="Library Badges settings">⚙</button></div>
      <div class="states"></div>
      <div class="tools"><input type="search" class="search" placeholder="Search this page" aria-label="Search this page"><select class="library" aria-label="Show items in, or not in, one library"></select></div>
      <div class="list"></div>
      <div class="foot"><select class="sort" aria-label="Sort the list"></select><button type="button" class="copy" title="Copy the items shown, one per line"></button></div>`);
    const search = panel.querySelector(".search");
    search.value = tally.query;
    let timer = null;
    search.addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        tally.query = search.value;
        renderTallyList(panel);
      }, 150);
    });
    for (const type of ["keydown", "keyup", "keypress"]) {
      search.addEventListener(type, (event) => {
        if (event.key !== "Escape") event.stopPropagation();
      });
    }
    for (const tab of panel.querySelectorAll(".tab")) {
      tab.addEventListener("click", () => {
        tally.tab = tab.dataset.tab;
        renderTallyList(panel);
        panel.querySelector(".list").scrollTop = 0;
      });
    }
    panel.querySelector(".gear").addEventListener("click", () => {
      toggleTally(false);
      openSettings();
    });
    const library = panel.querySelector(".library");
    library.addEventListener("change", () => {
      tally.library = library.value;
      renderTallyList(panel);
    });
    const sort = panel.querySelector(".sort");
    tallyOptions(sort, [["page", "Page order"], ["name", "A–Z"]], tally.sort);
    sort.addEventListener("change", () => {
      tally.sort = sort.value;
      renderTallyList(panel);
    });
    const copy = panel.querySelector(".copy");
    copy.addEventListener("click", () => copyList(copy));
  }

  function renderTallyList(panel) {
    if (!panel.childElementCount) buildTallyPanel(panel);
    if (panel.contains(card.anchor)) closeCard();
    const all = [...tally.items.values()];
    const artists = all.filter((item) => item.artist);
    const others = all.filter((item) => !item.artist);
    if (!(tally.tab === "artists" ? artists : others).length) tally.tab = artists.length ? "artists" : "items";
    for (const [tab, items, name, have] of [["items", others, TALLY_NAMES[tally.kind], "have"], ["artists", artists, "Artists", "artist"]]) {
      const button = panel.querySelector(`.tab[data-tab="${tab}"]`);
      button.hidden = !items.length;
      button.setAttribute("aria-pressed", tally.tab === tab);
      const total = document.createElement("b");
      total.textContent = `${items.filter((item) => item.state === have).length}/${items.length}`;
      button.replaceChildren(`${name} `, total);
    }
    const present = new Set(all.flatMap((item) => Object.keys(item.owned || {})));
    const codes = Object.keys(SERVER_NAMES).filter((code) => present.has(code));
    const watched = others.some((item) => item.note?.watched);
    const libraryOptions = [["", "Any library"], ...codes.flatMap((code) => [[code, `In ${SERVER_NAMES[code]}`], [`!${code}`, `Not in ${SERVER_NAMES[code]}`]]), ...(watched ? [["w", "Watched"], ["!w", "Not watched"]] : [])];
    if (!libraryOptions.some(([value]) => value === tally.library)) tally.library = "";
    tallyOptions(panel.querySelector(".library"), libraryOptions, tally.library);

    let view = tallyView();
    if (tally.filter[tally.tab] && !view.shown.length && !tally.query && !tally.library) {
      tally.filter[tally.tab] = "";
      view = tallyView();
    }
    const { items, states, counts, filter, shown } = view;
    const chips = [...states, ["all", "All"]].filter(([state]) => state === "all" || counts[state] || filter === state).map(([state, name]) => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "state";
      chip.dataset.state = state;
      chip.setAttribute("aria-pressed", filter === state);
      chip.textContent = `${name} ${state === "all" ? items.length : counts[state]}`;
      chip.addEventListener("click", () => {
        tally.filter[tally.tab] = state;
        renderTallyList(panel);
        panel.querySelector(`.state[data-state="${state}"]`)?.focus();
      });
      return chip;
    });
    panel.querySelector(".states").replaceChildren(...chips);

    const list = panel.querySelector(".list");
    const { scrollTop } = list;
    const parts = [];
    for (const [state, name] of states) {
      const rows = shown.filter((item) => item.state === state);
      if (!rows.length) continue;
      if (filter === "all") {
        const title = document.createElement("h4");
        title.textContent = `${name} (${rows.length})`;
        parts.push(title);
      }
      const ul = document.createElement("ul");
      ul.append(...rows.map(tallyRow));
      parts.push(ul);
    }
    if (!parts.length) {
      const empty = document.createElement("p");
      empty.className = "empty";
      empty.textContent = "Nothing matches.";
      parts.push(empty);
    }
    list.replaceChildren(...parts);
    list.scrollTop = scrollTop;
    const copy = panel.querySelector(".copy");
    copy.disabled = !shown.length;
    copy.textContent = `Copy ${shown.length}`;
    tally.rendered = tally.version;
  }

  function tallyOutside(event) {
    const path = event.composedPath();
    if (!path.includes(tally.host) && !path.includes(card.host)) toggleTally(false);
  }

  function tallyEscape(event) {
    if (event.key !== "Escape" || card.anchor) return;
    event.stopPropagation();
    toggleTally(false);
    tally.host.shadowRoot.querySelector(".count").focus();
  }

  function toggleTally(open) {
    tally.open = open;
    const panel = tally.host.shadowRoot.querySelector(".panel");
    panel.hidden = !open;
    tally.host.shadowRoot.querySelector(".count").setAttribute("aria-expanded", open);
    const listen = open ? "addEventListener" : "removeEventListener";
    document[listen]("pointerdown", tallyOutside, true);
    document[listen]("keydown", tallyEscape, true);
    if (open) renderTallyList(panel);
    else if (panel.contains(card.anchor)) closeCard();
  }

  // Bars and notices pages keep at the bottom of the window, which the counter sits above.
  const BOTTOM_BARS = '[data-testid="now-playing-bar"], .Root__now-playing-bar, ytd-miniplayer[active], [data-test="footer-player"], #page_player > *, #dropLaunch, div.footer[class*="css-"], .MuiSpeedDial-root';

  function placeTally() {
    if (!tally.host?.isConnected) return;
    let bottom = 16;
    for (const bar of document.querySelectorAll(BOTTOM_BARS)) {
      const box = bar.getBoundingClientRect();
      if (box.height && box.bottom > innerHeight - 80 && box.right > innerWidth - 80 && box.top < innerHeight) bottom = Math.max(bottom, innerHeight - box.top + 12);
    }
    bottom = `${Math.round(Math.min(bottom, innerHeight * 0.6))}px`;
    if (tally.host.style.getPropertyValue("--bottom") !== bottom) tally.host.style.setProperty("--bottom", bottom);
  }

  function removeTally() {
    lastTallyVersion = -1;
    if (!tally.host) return;
    if (tally.open) toggleTally(false);
    tally.host.remove();
  }

  function renderTally() {
    if (tally.settings?.displayCounter === "off" || tally.items.size < 8) return removeTally();
    if (tally.host?.isConnected && tally.version === lastTallyVersion && tally.open === lastTallyOpen) return;
    lastTallyVersion = tally.version;
    lastTallyOpen = tally.open;
    if (!tally.host) {
      tally.host = document.createElement("div");
      tally.host.id = "library-badges-tally";
      const shadow = tally.host.attachShadow({ mode: "open" });
      setHtml(shadow, `<style>
        :host { all: initial; position: fixed; right: 16px; bottom: var(--bottom, 16px); z-index: 2147483646; color-scheme: dark; }
        .count, .panel { font: 600 12px/1.3 system-ui, -apple-system, "Segoe UI", sans-serif; letter-spacing: normal; text-align: left; }
        .count { display: flex; align-items: center; gap: 8px; margin-left: auto; min-height: 36px; padding: 0 13px 0 10px; border-radius: 999px; background: rgba(21, 24, 33, 0.92); border: 1px solid #10b981;
          color: #e5e7eb; font-size: 13px; cursor: pointer; box-shadow: 0 4px 16px rgba(0, 0, 0, 0.4); }
        .count.zero { border-color: #374151; color: #9ca3af; }
        .count:hover { background: #1f2430; }
        .ring { width: 18px; height: 18px; border-radius: 50%; background: conic-gradient(#10b981 var(--part, 0%), #374151 0); -webkit-mask: radial-gradient(circle, transparent 5px, #000 5.5px); mask: radial-gradient(circle, transparent 5px, #000 5.5px); }
        .panel { display: flex; flex-direction: column; box-sizing: border-box; width: min(364px, calc(100vw - 32px)); max-height: min(60vh, calc(100vh - var(--bottom, 16px) - 60px)); margin-bottom: 8px; border-radius: 10px;
          background: #151821; border: 1px solid #374151; color: #e5e7eb; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.5); }
        .panel[hidden] { display: none; }
        .panel > * { flex: none; padding: 0 12px; }
        .tabs { display: flex; gap: 16px; border-bottom: 1px solid #2f3542; }
        .tab, .gear, .state, .copy, li button { all: unset; cursor: pointer; }
        .tab[hidden] { display: none; }
        .tab { padding: 11px 0; color: #9ca3af; }
        .tab b { color: #10b981; }
        .tab[aria-pressed="true"] { color: #fff; box-shadow: 0 -2px #10b981 inset; }
        .gear { margin-left: auto; padding: 6px 2px; color: #9ca3af; font-size: 17px; }
        :is(.tab, .gear, .copy):hover { color: #fff; }
        .states { display: flex; flex-wrap: wrap; gap: 4px; padding-top: 8px; }
        .state { padding: 6px 8px; border-radius: 6px; color: #b6bdc9; font-size: 11.5px; }
        .state:hover { background: #1f2430; }
        .state[aria-pressed="true"] { background: #283040; color: #fff; }
        .tools { display: flex; gap: 6px; padding-top: 8px; padding-bottom: 8px; }
        .search { flex: 1; min-width: 0; box-sizing: border-box; padding: 6px 9px; border-radius: 6px; border: 1px solid #374151; background: #0c0d12; color: #e5e7eb; font: inherit; font-weight: 500; }
        select { max-width: 140px; padding: 3px 6px; border-radius: 6px; border: 1px solid #374151; background: #0c0d12; color: #d1d5db; font: inherit; font-size: 11px; cursor: pointer; }
        .list { flex: 1 1 auto; min-height: 0; overflow-y: auto; }
        .empty { margin: 10px 0; color: #9ca3af; font-weight: 500; }
        .foot { display: flex; align-items: center; justify-content: space-between; padding-top: 7px; padding-bottom: 7px; border-top: 1px solid #2f3542; }
        .copy { padding: 5px 2px; color: #9ca3af; }
        .copy:disabled { opacity: 0.5; cursor: default; }
        h4 { margin: 10px 0 4px; font-size: 12px; color: #9ca3af; }
        ul { list-style: none; margin: 0; padding: 0; }
        li { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 4px 0; border-top: 1px solid #1f2430; }
        ul:first-child > li:first-child { border-top: none; }
        li button { flex: 1; min-width: 0; padding: 2px 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }
        li button:hover { color: #10b981; }
        :is(button, input, select):focus-visible { outline: 2px solid #10b981; outline-offset: -2px; }
        .count:focus-visible { outline-offset: 2px; }
        ${MARK_STYLE}
        .lbm.lbm { flex: none; margin: 0 !important; box-shadow: none; opacity: 1; }
      </style><div class="panel" hidden></div><button type="button" class="count" aria-expanded="false"><span class="ring"></span><span class="number"></span></button>`);
      shadow.querySelector(".count").addEventListener("click", () => toggleTally(!tally.open));
      addEventListener("resize", placeTally);
    }
    if (!tally.host.isConnected) document.documentElement.append(tally.host);
    placeTally();
    const items = [...tally.items.values()];
    const artists = items.filter((item) => item.artist);
    const others = items.length - artists.length;
    const countOf = (state) => items.filter((item) => item.state === state).length;
    const [have, coming, unsure, haveArtists] = ["have", "coming", "unsure", "artist"].map(countOf);
    const [part, total] = others ? [have, others] : [haveArtists, artists.length];
    const text = [
      others ? `${have} of ${others} on this page in your library` : "",
      artists.length ? `${haveArtists} of ${plural(artists.length, "artist")}${others ? "" : " on this page in your library"}` : "",
      coming ? `${coming} on the way` : "",
      unsure ? `${unsure} not sure` : "",
    ].filter(Boolean).join(" · ");
    if (text !== tally.countText) {
      tally.countText = text;
      const count = tally.host.shadowRoot.querySelector(".count");
      count.classList.toggle("zero", part === 0);
      count.title = text;
      count.setAttribute("aria-label", text);
      count.querySelector(".number").textContent = part;
      count.querySelector(".ring").style.setProperty("--part", `${(100 * part) / total}%`);
    }
    if (tally.open && tally.rendered !== tally.version) renderTallyList(tally.host.shadowRoot.querySelector(".panel"));
  }

  // A page listing an album's versions marks only the one you have: each library's icon goes on the release its copy is
  // tagged with, or on the closest digital one by the same title, then the same edition wording, then the first listed.
  // RateYourMusic gives the primary issue's title link an address ending in ".p/", and it's listed first here.
  const EDITION_WORDS = /deluxe|expanded|anniversary|remaster|bonus|special|collector|complete|super/gi;
  const PHYSICAL_FORMAT = /\b(?:vinyl|lp|cd|cassette|sacd|dvd|blu-?ray|minidisc|8-?track|shellac)\b/i;

  function editionOf(title) {
    return [...new Set(String(title).toLowerCase().match(EDITION_WORDS) || [])].sort().join();
  }

  function rymDigitalIssues(section) {
    const issues = [];
    for (const row of section.querySelectorAll(".issue_info:not(.release_view)")) {
      const link = [...row.querySelectorAll('a[href*="/release/"]')].find((a) => a.textContent.trim());
      if (!link) continue;
      const details = row.textContent.replace(link.textContent, " ");
      if (/\b(?:digital|streaming)\b/i.test(details) && !PHYSICAL_FORMAT.test(details)) {
        const title = link.textContent.trim();
        issues.push({ link, title, edition: title, digital: true, primary: /\.p\/?$/.test(link.getAttribute("href")) });
      }
    }
    return issues.sort((a, b) => Number(b.primary) - Number(a.primary));
  }

  function closestIssue(issues, title) {
    return issues.find((issue) => matchKey(issue.title) === matchKey(title)) || issues.find((issue) => editionOf(issue.edition) === editionOf(title)) || issues[0];
  }

  // Plex's MusicBrainz ID is its own metadata match (often the first CD release), not the file's tag, so an untagged
  // Plex copy sits with the release its Navidrome or Jellyfin copy is tagged with.
  function markVersions(group, albumTitle, versions, hrefs) {
    const digital = versions.filter((version) => version.digital);
    const taggedVersion = (code) => group.r?.[code] && versions.find((version) => version.id === group.r[code]);
    const localTag = taggedVersion("n") || taggedVersion("j");
    const marks = new Map();
    for (const [code, id] of Object.entries(orderedOwned(group, "music") || {})) {
      const tagged = taggedVersion(code) || (code === "p" && localTag);
      const version = tagged || closestIssue(digital, group.v?.[code] || albumTitle);
      if (!version) continue;
      const mark = marks.get(version) || { owned: {}, how: "closest digital release" };
      mark.owned[code] = id;
      if (tagged) mark.how = "MusicBrainz release ID";
      marks.set(version, mark);
    }
    for (const [version, { owned, how }] of marks) placeMarker(version.link, owned, hrefs, how, null);
  }

  function scanRymIssues(index, hrefs) {
    // The page can hold more than one copy of the list, not all of them visible.
    for (const section of document.querySelectorAll(".section_issues")) {
      const issues = rymDigitalIssues(section);
      if (alreadyScanned(section, String(issues.length))) continue;
      for (const old of section.querySelectorAll(".lbm")) old.remove();
      const album = parseRym();
      if (!album || !issues.length) continue;
      const group = addTitleMatch(lookupStreaming(index, album).group, lookupAlbum(index, album.artists, [album.title]));
      markVersions(group, album.title, issues, hrefs);
    }
  }

  // A title link's cover is the nearby link to the same release that holds an image, when it's big enough for the icons.
  function rymCover(link) {
    const href = link.getAttribute("href");
    let row = link.parentElement;
    for (let depth = 0; row && depth < 8; depth++, row = row.parentElement) {
      const cover = [...row.querySelectorAll('a[href*="/release/"]')].find((a) => a.getAttribute("href") === href && a.querySelector("img"));
      if (cover) return bigCover(cover) ? cover : null;
    }
    return null;
  }

  // Chart rows carry their own Spotify links, which match exactly; other links fall back to the artist and title in the URL.
  // On an artist page, a collaboration's link names every artist ("laufey-sinfoniuhljomsveit-islands"), so the page's
  // own artist is tried too when the link's artist includes it.
  function scanRym(index, hrefs) {
    scanRymIssues(index, hrefs);
    const pageSlug = currentPath().match(/^\/artist\/([^/]+)/)?.[1];
    const pageArtist = pageSlug ? document.querySelector("h1.artist_name_hdr")?.textContent.trim() || slugText(pageSlug) : "";
    for (const link of document.querySelectorAll('a[href*="/release/"]')) {
      if (link.closest(".release_navigation_guidance, .section_issues")) continue;
      if (alreadyScanned(link)) continue;
      const url = linkUrl(link);
      const match = url?.pathname.match(/^\/release\/[^/]+\/([^/]+)\/([^/]+)\/?$/);
      const text = link.textContent.trim();
      if (!match || !text || url.hostname !== location.hostname || url.pathname === currentPath()) continue;
      const media = link.closest(".page_charts_section_charts_item")?.querySelector('[id^="media_link_button_container"]');
      const byId = lookupStreaming(index, { spotifyIds: mediaIds(media, "spotify"), tidalIds: mediaIds(media, "tidal"), appleIds: appleMediaIds(media), deezerIds: mediaIds(media, "deezer") });
      const collaboration = pageArtist && match[1] !== pageSlug && `-${match[1]}-`.includes(`-${pageSlug}-`);
      const group = addTitleMatch(byId.group, lookupRelease(index, match[1], match[2], text, collaboration ? [pageArtist] : []));
      const owned = orderedOwned(group, "music");
      const how = byId.group ? byId.how : "artist and title";
      const download = wantsDownload("music", group, { artists: [slugText(match[1])], title: text, deezerIds: mediaIds(media, "deezer"), tidalIds: mediaIds(media, "tidal") });
      countItem(url.pathname.replace(/\/$/, ""), owned, { label: `${slugText(match[1])} – ${text}`, el: link, how, download });
      const cover = rymCover(link);
      // A title that's a block of its own (New Music's lists) takes the icons at the end of its text, not on a line below.
      const block = !cover && getComputedStyle(link).display === "block";
      if (block) link.classList.add("lbm-flow");
      const at = block ? inlineSlot(link) : link;
      removeMarkers(at);
      if (cover) removeMarkers(cover);
      if (owned) placeMarker(at, owned, hrefs, how, cover, null, download);
      else placeGet(at, download, cover);
    }
    markArtists(index, hrefs, rymArtists());
  }

  // Charts put the "&" between artists inside the first one's link, after the name, so the icons go before it.
  function rymNameSlot(link) {
    const name = [...link.querySelectorAll(".ui_name_locale_original, .ui_name_locale_language")].at(-1);
    if (!name) return link;
    if (!name.nextElementSibling?.classList.contains("lbm-slot")) {
      const slot = document.createElement("span");
      slot.className = "lbm-slot";
      name.after(slot);
    }
    return name.nextElementSibling;
  }

  // RateYourMusic's charts, lists, search results and other pages link each artist. An artist's own page only marks the
  // info box (members, related artists), a release page none, and prose (reviews, biographies) is left alone.
  function rymArtists() {
    // A release page marks its credits, apart from the release's own artists.
    const release = currentPath().startsWith("/release/");
    const within = release ? ".section_credits " : currentPath().startsWith("/artist/") ? ".artist_info " : "";
    const own = release ? new Set([...document.querySelectorAll(".album_info a.artist")].map((a) => linkUrl(a)?.pathname.replace(/\/$/, ""))) : null;
    return [...document.querySelectorAll(`${within}a[href^="/artist/"]`)]
      .filter((link) => !own?.has(linkUrl(link)?.pathname.replace(/\/$/, "")))
      .filter((link) => /^\/artist\/[^/]+\/?$/.test(linkUrl(link).pathname) && linkUrl(link).pathname !== currentPath()
        && link.textContent.trim() && !link.closest(within ? ".lbm" : ".rendered_text, .ui_breadcrumb_frame, .lbm"))
      .map((link) => {
        // A localized name comes after the original one.
        const original = link.querySelector(".ui_name_locale_original")?.textContent.trim();
        const localized = link.querySelector(".ui_name_locale_language")?.textContent.trim();
        const name = original ? `${original}${localized ? ` [${localized}]` : ""}` : link.textContent.trim();
        return { item: link, key: linkUrl(link).pathname.replace(/\/$/, ""), name, link: rymNameSlot(link) };
      });
  }

  // Letterboxd's grids only carry a title and year. A match one year off is confirmed against the film's TMDB ID
  // from its page, fetched once and remembered.
  const TMDB_CACHE_KEY = "letterboxdTmdb";
  const TMDB_CACHE_LIMIT = 2000;
  let verifyQueue = Promise.resolve();

  function letterboxdTmdb(slug) {
    const known = gm.get(TMDB_CACHE_KEY, {});
    if (Object.hasOwn(known, slug)) return Promise.resolve(known[slug]);
    const run = async () => {
      const res = await fetch(`${location.origin}/film/${slug}/`, { credentials: "include" });
      if (!res.ok) return null;
      const html = await res.text();
      const id = html.match(/data-tmdb-id="(\d+)"/)?.[1];
      const type = html.match(/data-tmdb-type="(\w+)"/)?.[1] === "tv" ? "tv" : "movie";
      const value = id ? `${type}:${id}` : null;
      const cache = gm.get(TMDB_CACHE_KEY, {});
      cache[slug] = value;
      const keys = Object.keys(cache);
      for (const old of keys.slice(0, Math.max(0, keys.length - TMDB_CACHE_LIMIT))) delete cache[old];
      gm.set(TMDB_CACHE_KEY, cache);
      return value;
    };
    const result = verifyQueue.then(run, run);
    verifyQueue = result.catch(() => null);
    return result;
  }

  // Posters don't say whether an item is a film or a show, so a missing one offers both Radarr and Sonarr. A check that
  // finishes after the page was marked again (a rebuilt index) is dropped.
  function scanLetterboxd(index, hrefs) {
    const currentSlug = currentPath().match(/^\/film\/([^/]+)/)?.[1];
    const pass = scanned;
    for (const poster of document.querySelectorAll("[data-item-slug][data-item-name]")) {
      if (alreadyScanned(poster, poster.dataset.itemSlug)) continue;
      const slug = poster.dataset.itemSlug;
      const match = poster.dataset.itemName.match(/^(.*)\s\((\d{4})\)$/);
      if (!match || slug === currentSlug) continue;
      const film = { title: match[1], year: match[2] };
      const found = lookupFilm(index, film.title, Number(film.year));
      const owned = orderedOwned(found?.group, "films");
      const holder = poster.parentElement;
      const mark = (how) => {
        const note = ownedNote("films", found.group, film);
        countItem(slug, owned, { label: poster.dataset.itemName, el: holder, how, note });
        placeMarker(holder, owned, hrefs, how, holder, note, wantsDownload("films", found.group, film));
      };
      const markMissing = () => {
        const download = wantsDownload("films", null, film);
        countItem(slug, null, { label: poster.dataset.itemName, el: holder || poster, download });
        if (holder) placeGet(holder, download, holder);
      };
      if (!owned || !holder) {
        markMissing();
      } else if (found.exact) {
        mark("title and year");
      } else {
        countItem(slug, null, { label: poster.dataset.itemName, el: holder });
        const settle = (tmdb) => {
          if (scanned !== pass) return;
          if (tmdb && lookupGroup(index, [`tmdb:${tmdb}`]) === found.group) return mark("TMDB ID");
          markMissing();
          renderTally();
        };
        letterboxdTmdb(slug).then(settle, () => settle(null));
      }
    }
  }

  // Marks one link: in the corner when it wraps (or overlays) a cover or poster, otherwise right after the link text.
  // The strip placed for each link, so the ↓ joins the icons of the libraries that have the item.
  const strips = new WeakMap();

  function placeStrip(link, info, poster, old = null) {
    const marker = createStrip(info, !!poster);
    if (!marker) return;
    strips.set(link, { marker, info });
    if (!old) return attachMarker(link, marker, poster);
    marker.style.cssText = old.style.cssText;
    marker.addEventListener("click", (event) => event.stopPropagation());
    old.replaceWith(marker);
  }

  function placeMarker(link, owned, hrefs, how, poster = coverOf(link) ? link : null, note = null, download = null) {
    placeStrip(link, { owned, hrefs, how, note, download }, poster);
    if (poster && tally.settings?.displayDim === "on" && inLibrary(owned)) poster.classList.add("lbm-dimmed");
  }

  function placeGet(link, download, poster = coverOf(link) ? link : null) {
    const placed = strips.get(link);
    const old = placed?.marker.isConnected ? placed : null;
    if (download) placeStrip(link, { ...old?.info, download }, poster, old?.marker);
  }

  // Corner icons go first in the cover, absolutely positioned without offsets, so they sit at its top-left corner
  // without the page's own elements being repositioned (sites lay covers out relative to their own containers).
  function attachMarker(link, marker, poster, fontSize = null) {
    marker.addEventListener("click", (event) => event.stopPropagation());
    if (poster) {
      const corner = poster.querySelectorAll(":scope > .lbm-poster");
      if (corner.length) corner[corner.length - 1].after(marker);
      else poster.prepend(marker);
      return;
    }
    // Icons center on the title's capitals, using the title's own size: it's often larger than the element around it.
    marker.style.setProperty("--lbm-text", fontSize || getComputedStyle(link).fontSize);
    let after = link;
    while (after.nextElementSibling?.classList.contains("lbm")) after = after.nextElementSibling;
    after.insertAdjacentElement("afterend", marker);
  }

  function removeMarkers(link) {
    for (const box of [link, link.parentElement].filter(Boolean)) {
      box.classList.remove("lbm-dimmed");
      for (const old of box.querySelectorAll(":scope > .lbm-poster")) old.remove();
    }
    for (const old of link.querySelectorAll(":scope > .lbm")) old.remove();
    while (link.nextElementSibling?.classList.contains("lbm")) link.nextElementSibling.remove();
  }

  // Albums get the ↓ while Navidrome (where downloads land) doesn't have them, films and shows while no library has
  // them. A film or show Radarr or Sonarr already has gets that service's icon instead, since it's on its way.
  // An album Navidrome probably has under another credit or title also carries that possible match. With the ↓ turned
  // off, only the possible match is kept. An item that needs no ↓ keeps its name, for the hover card.
  function wantsDownload(kind, group, item) {
    const s = tally.settings;
    if (!s || !item) return null;
    const missing = kind === "music" && navidrome.configured(s) ? !group?.n : !orderedOwned(group, kind);
    if (!missing || (kind !== "music" && kind !== "films")) return { kind, item, arr: null, possible: null, hidden: true };
    const possible = kind === "music" && navidrome.configured(s) && markerIndex ? possibleAlbum(markerIndex, item) : null;
    const hidden = s.displayGet === "off";
    return { kind, item, arr: kind === "films" && !hidden ? arrEntry(item) : null, possible, hidden };
  }

  // What Radarr and Sonarr already have, by TMDB, IMDb or TVDB ID and by title and year, as [code, title slug,
  // monitored]. Radarr's full list is large, so it's cached for 30 minutes; clicking a film's or show's ↓ expires it,
  // and coming back to the tab fetches it again, so what you just added shows its icon.
  const ARR_KEY = "arrItems";
  const ARR_TTL = 30 * 60 * 1000;
  let arrItems = {};
  let arrLoading = null;

  async function fetchArrItems(s) {
    const items = {};
    const add = (keys, entry) => {
      for (const key of keys) if (key && !(key in items)) items[key] = entry;
    };
    if (radarr.configured(s) && s.radarrApiKey) {
      for (const movie of (await radarr.get(s, "/movie")) || []) {
        add([movie.tmdbId && `tmdb:movie:${movie.tmdbId}`, movie.imdbId && `imdb:${movie.imdbId}`, movie.year && filmKey(movie.title, movie.year)], ["r", movie.titleSlug, movie.monitored ? 1 : 0]);
      }
    }
    if (sonarr.configured(s) && s.sonarrApiKey) {
      for (const series of (await sonarr.get(s, "/series")) || []) {
        const keys = [series.tmdbId && `tmdb:tv:${series.tmdbId}`, series.tvdbId && `tvdb:tv:${series.tvdbId}`, series.imdbId && `imdb:${series.imdbId}`];
        const stats = series.statistics || {};
        add([...keys, series.year && filmKey(series.title, series.year)], ["o", series.titleSlug, series.monitored ? 1 : 0, stats.episodeFileCount || 0, stats.episodeCount || 0]);
      }
    }
    return items;
  }

  function loadArrItems(s, onFresh) {
    if (arrLoading || (!(radarr.configured(s) && s.radarrApiKey) && !(sonarr.configured(s) && s.sonarrApiKey))) return;
    const sig = `${INDEX_VERSION}|${s.radarrUrl}|${s.sonarrUrl}`;
    const cached = gm.get(ARR_KEY, null);
    if (cached?.sig === sig) {
      arrItems = cached.items;
      if (Date.now() - cached.builtAt < ARR_TTL) return;
    }
    arrLoading = fetchArrItems(s).then((items) => {
      gm.set(ARR_KEY, { sig, builtAt: Date.now(), items });
      arrItems = items;
      onFresh();
    }, () => {}).finally(() => {
      arrLoading = null;
    });
  }

  function expireArrItems() {
    const cached = gm.get(ARR_KEY, null);
    if (cached) gm.set(ARR_KEY, { ...cached, builtAt: 0 });
  }

  function arrEntry(item) {
    const keys = [
      item.tmdb && `tmdb:${item.type || "movie"}:${item.tmdb}`,
      item.imdb && `imdb:${item.imdb}`,
      item.year && filmKey(item.title, Number(item.year)),
    ];
    for (const key of keys) if (key && arrItems[key]) return arrItems[key];
    return null;
  }

  function arrLink(s, [code, slug]) {
    return code === "r" ? `${s.radarrUrl}/movie/${slug}` : `${s.sonarrUrl}/series/${slug}`;
  }

  function arrState([, , monitored, have, total]) {
    return have !== undefined && total > 0 ? `${have}/${total} episodes${monitored ? "" : ", not monitored"}` : monitored ? "monitored" : "not monitored";
  }

  // Where a missing item can be downloaded or added, the chosen default first. Albums carry their artists, title and
  // Deezer IDs; films and shows their type, title and year.
  function downloadLinks(s, { kind, item, hidden }) {
    if (!s || hidden) return [];
    if (kind === "music") {
      const album = { artists: item.artists || [], title: item.title, deezerIds: item.deezerIds || [], tidalIds: item.tidalIds || [] };
      return albumDownloaders(s)
        .map((code) => ({ code, href: SERVERS[code].link(s, album), title: code === "k" ? "Open slskd's search page" : `${code === "c" ? "Buy" : "Download"} "${albumQuery(album)}" with ${SERVER_NAMES[code]}` }));
    }
    const links = [];
    if (item.type !== "tv" && radarr.configured(s)) links.push({ code: "r", href: radarrAddLink(s, item), title: `Add "${item.title}" in Radarr` });
    if (item.type !== "movie" && sonarr.configured(s)) links.push({ code: "o", href: sonarr.link(s, item, null), title: `Add "${item.title}" in Sonarr` });
    return links;
  }

  // Discogs names artists with a number for disambiguation ("Tinashe (2)") and an asterisk for name variations.
  function discogsName(text) {
    const name = text.replace(/\*$/, "").replace(/\s*\(\d+\)$/, "").trim();
    return name === "Various" ? "Various Artists" : name;
  }

  // Discogs artist pages list releases by title, with the artist in the header; collections, wantlists, labels and
  // search results show the artist on each card. Expanded versions of an album, and the version tables on master and
  // release pages, are left alone so each album is marked once.
  const discogsAlbums = linkScanner('a[href*="/master/"], a[href*="/release/"]', "music",
    (url) => {
      const [, type, id] = url.pathname.match(/^\/(?:[a-z]{2}\/)?(master|release)\/(\d+)/) || [];
      return type ? `${type}:${id}` : null;
    },
    (index, link, key, label) => {
      // A master or release page's other links to releases are its own versions; only its recommendations are other albums.
      if (key.startsWith("release:") && /^\/(?:[a-z]{2}\/)?(?:master|release)\//.test(currentPath()) && !link.closest("#release-recommendations")) return { skip: true };
      const pageArtist = /^\/(?:[a-z]{2}\/)?artist\//.test(currentPath()) ? document.querySelector("h1")?.textContent : "";
      // The artist comes from the item's own card; a link outside any card (Discogs' "Random Item") is skipped. Only
      // Discogs' own links count, since other userscripts add MusicBrainz artist and release links beside them.
      const own = (el, selector) => [...(el?.querySelectorAll(selector) || [])].filter((a) => linkUrl(a)?.hostname === location.hostname);
      let card = null;
      if (!pageArtist) {
        card = link.parentElement;
        for (let depth = 0; card && depth < 5 && !own(card, 'a[href*="/artist/"]').length; depth++) card = card.parentElement;
        const items = new Set(own(card, 'a[href*="/master/"], a[href*="/release/"]').map((other) => other.getAttribute("href").match(/\/(?:master|release)\/(\d+)/)?.[1]));
        if (items.size > 1) return { skip: true };
      }
      const artist = discogsName(pageArtist || own(card, 'a[href*="/artist/"]')[0]?.textContent || "");
      if (!artist) return { skip: true };
      const item = { artists: [artist], title: label };
      // List rows cap the title's width well short of the next column, so the icons after a long title would wrap.
      const cell = !coverOf(link) && link.closest('tr[class*="textWithCoversRow"] td');
      for (let el = link.parentElement; cell && el && cell.contains(el); el = el.parentElement) {
        if (getComputedStyle(el).maxWidth !== "none") el.classList.add("lbm-wide");
      }
      return { group: lookupAlbum(index, item.artists, [label]), how: "artist and title", label: `${artist} – ${label}`, item };
    },
    '[class*="versionsTextWithCoversRow"], [class*="mobileStacked"], [class*="mobileVersions"], [class*="actionsDropdown"]');

  // Discogs' header is in a shadow root, so its search suggestions need their own styles and observer.
  const watchedRoots = new Set();

  function watchRoot(root) {
    if (watchedRoots.has(root)) return;
    watchedRoots.add(root);
    const style = document.createElement("style");
    style.textContent = document.getElementById("library-badges-marks")?.textContent || MARK_STYLE;
    root.append(style);
    markerObserver?.observe(root, { childList: true, subtree: true });
  }

  function scanDiscogsSuggestions(index, hrefs) {
    const root = document.querySelector('[id^="__header_root"]')?.shadowRoot;
    if (!root) return;
    watchRoot(root);
    const albums = [];
    const artists = [];
    for (const item of root.querySelectorAll('li > a[role="option"]')) {
      const [, type, id] = linkUrl(item)?.pathname.match(/^\/(?:[a-z]{2}\/)?(artist|master|release)\/(\d+)/) || [];
      const titleEl = item.querySelector('[class*="_titleLink"]');
      if (!type || !titleEl) continue;
      const row = { item, key: `${type}:${id}`, link: inlineSlot(titleEl), poster: null, transient: true };
      const artist = discogsName(titleEl.nextElementSibling?.textContent || "");
      if (type === "artist") artists.push({ ...row, name: discogsName(ownText(titleEl)) });
      else albums.push({ ...row, title: ownText(titleEl), artists: artist ? [artist] : [] });
    }
    markAlbums(index, hrefs, albums);
    markArtists(index, hrefs, artists);
  }

  const discogsArtistId = (path) => path.match(/^\/(?:[a-z]{2}\/)?artist\/(\d+)[^/]*$/)?.[1];

  function scanDiscogs(index, hrefs) {
    discogsAlbums(index, hrefs);
    scanDiscogsSuggestions(index, hrefs);
    const artists = [];
    for (const card of document.querySelectorAll('[class*="listing-card-kind-artist"]')) {
      const link = card.querySelector("a.hifi-title-link");
      artists.push({ item: card, key: link && discogsArtistId(linkUrl(link).pathname), name: discogsName(link?.textContent || ""), link });
    }
    // Names beside albums in search results, lists and discographies, and the members, groups and aliases in an artist
    // page's info table. Release pages' credits and profile text are left alone.
    const current = discogsArtistId(currentPath());
    if (!/^\/(?:[a-z]{2}\/)?(?:master|release)\//.test(currentPath())) {
      for (const link of document.querySelectorAll('a[href*="/artist/"]')) {
        const url = linkUrl(link);
        const id = url?.hostname === location.hostname && !url.search && discogsArtistId(url.pathname);
        if (!id || id === current || coverOf(link) || link.closest('[class*="listing-card-kind-artist"], [class*="profileText"], [class*="actionsDropdown"], footer, .lbm')) continue;
        artists.push({ item: link, key: id, name: discogsName(link.textContent), link });
      }
    }
    markArtists(index, hrefs, artists);
  }

  // Bandcamp lists albums in artist discography grids and "more from" sidebars (singles there link to their track
  // page), recommendations under albums, track pages (the album they're from), fan collections, search results, the discover page and
  // the players in Bandcamp Daily articles. The discover page reuses its cards for other albums when the filters
  // change, so each card remembers which album it was marked for.
  function musicGridArtists(doc, band) {
    const artists = new Map();
    for (const item of doc.querySelectorAll(".music-grid-item")) {
      const href = item.querySelector('a[href*="/album/"], a[href*="/track/"]')?.getAttribute("href");
      if (href) artists.set(new URL(href, location.href).pathname, item.querySelector(".artist-override")?.textContent.trim() || band);
    }
    return artists;
  }

  // A label's sidebar lists other artists' albums without naming them, so their artists come from the label's
  // discography page, fetched once per page.
  let labelArtists = null;

  function bandcampLabelArtists(band, rescan) {
    if (labelArtists?.page === location.pathname) return labelArtists.artists;
    labelArtists = { page: location.pathname, artists: null };
    const entry = labelArtists;
    fetch("/music", { credentials: "same-origin" })
      .then((response) => (response.ok ? response.text() : ""))
      .then((html) => musicGridArtists(new DOMParser().parseFromString(html, "text/html"), band), () => new Map())
      .then((artists) => {
        entry.artists = artists;
        if (labelArtists === entry) rescan();
      });
    return null;
  }

  function bandcampItems(rescan) {
    const band = ownText(document.querySelector("#band-name-location .title")) || document.querySelector('meta[property="og:site_name"]')?.content || "";
    const og = document.querySelector('meta[property="og:title"]')?.content || "";
    const pageArtist = og.includes(", by ") ? og.slice(og.lastIndexOf(", by ") + 5).trim() : band;
    const byline = (el) => el?.textContent.replace(/^\s*by\s+/i, "").trim() || "";
    const items = [];
    for (const item of document.querySelectorAll(".music-grid-item")) {
      const titleEl = item.querySelector(".title");
      const override = titleEl?.querySelector(".artist-override");
      const title = ownText(titleEl);
      items.push({ item, link: item.querySelector('a[href*="/album/"], a[href*="/track/"]'), title, artist: override?.textContent.trim() || band });
    }
    const sidebar = document.querySelectorAll("#discography .trackTitle");
    const sidebarArtists = sidebar.length && pageArtist !== band ? bandcampLabelArtists(band, rescan) : null;
    for (const item of sidebar) {
      const link = item.querySelector('a[href*="/album/"], a[href*="/track/"]');
      const artist = pageArtist === band ? band : sidebarArtists?.get(link ? linkUrl(link)?.pathname : "");
      items.push({ item, link, title: ownText(link) || link?.textContent.trim(), artist, poster: item.closest("li")?.querySelector("a.thumbthumb") });
    }
    for (const item of document.querySelectorAll(".mplayer .mpalbuminfo")) {
      const link = item.querySelector('a.mptralbum[href*="/album/"]');
      items.push({ item, link, title: link?.textContent.trim(), artist: item.querySelector(".mpartist")?.textContent.trim(), artistEl: item.querySelector(".mpartist") });
    }
    for (const item of document.querySelectorAll("li.recommended-album")) {
      items.push({ item, link: item.querySelector("a.album-link"), title: item.dataset.albumtitle, artist: item.dataset.artist, poster: item.querySelector(".album-art-container") });
    }
    // Private albums in your own collection have no album link, only the title and a link to the artist.
    for (const item of document.querySelectorAll(".collection-item-container")) {
      const titleEl = item.querySelector(".collection-item-title");
      const poster = item.querySelector(".collection-item-art-container, .tralbum-art-container") || item.querySelector("img")?.closest("div");
      const privateAlbum = titleEl?.classList.contains("private") && item.dataset.tralbumtype === "a";
      const link = privateAlbum ? titleEl : item.querySelector('a[href*="/album/"]');
      items.push({ item, link, key: privateAlbum ? `bandcamp:album:${item.dataset.tralbumid}` : "", title: ownText(titleEl) || titleEl?.firstChild?.textContent.trim(), artist: byline(item.querySelector(".collection-item-artist")), artistEl: item.querySelector(".collection-item-artist"), poster });
    }
    for (const item of document.querySelectorAll("li.searchresult")) {
      if (item.querySelector(".itemtype")?.textContent.trim().toUpperCase() !== "ALBUM") continue;
      const link = item.querySelector(".heading a");
      items.push({ item, link, title: ownText(link) || link?.textContent.trim(), artist: byline(item.querySelector(".subhead")), artistEl: item.querySelector(".subhead"), poster: item.querySelector(".artcont .art") });
    }
    for (const item of document.querySelectorAll("li.tralbum-card")) {
      const titleEl = item.querySelector(".title");
      const title = ownText(titleEl) || titleEl?.textContent.trim();
      items.push({ item, link: item.querySelector('a.stretch-link[href*="/album/"]'), title, artist: byline(item.querySelector(".attribution-meta")), artistEl: item.querySelector(".attribution-meta"), poster: item.querySelector(".image-container") });
    }
    const nameLink = document.querySelector('#name-section a[href*="/album/"]');
    if (nameLink) items.push({ item: nameLink, link: nameLink, title: ownText(nameLink.querySelector(".fromAlbum") || nameLink) || nameLink.textContent.trim(), artist: pageArtist });
    return items;
  }

  function scanBandcamp(index, hrefs) {
    trackTallyPage();
    const rescan = () => {
      scanBandcamp(index, hrefs);
      renderTally();
    };
    const artists = [];
    for (const { item, link, key: itemKey, title, artist, artistEl, poster } of bandcampItems(rescan)) {
      if (artist && artistEl) artists.push({ item: artistEl, key: symbolKey(artist), name: artist, link: inlineSlot(artistEl) });
      const url = !itemKey && link ? linkUrl(link) : null;
      const key = itemKey || (url && url.origin + url.pathname);
      if (!link || !key || !title || !artist) continue;
      if (url?.pathname === currentPath() || alreadyScanned(item, key)) continue;
      for (const old of item.querySelectorAll(".lbm")) old.remove();
      for (const dimmed of item.querySelectorAll(".lbm-dimmed")) dimmed.classList.remove("lbm-dimmed");
      const group = lookupAlbum(index, [artist], [title]);
      const owned = orderedOwned(group, "music");
      const download = wantsDownload("music", group, { artists: [artist], title });
      countItem(key, owned, { label: `${artist} – ${title}`, el: item, how: "artist and title", download });
      const cover = poster ?? (link.querySelector("img") ? link : null);
      if (owned) placeMarker(link, owned, hrefs, "artist and title", cover, null, download);
      else placeGet(link, download, cover);
    }
    for (const item of document.querySelectorAll("li.searchresult")) {
      if (item.querySelector(".itemtype")?.textContent.trim().toUpperCase() !== "ARTIST") continue;
      const link = item.querySelector(".heading a");
      artists.push({ item, key: link && linkUrl(link)?.hostname, name: ownText(link), link });
    }
    markArtists(index, hrefs, artists);
  }

  // Artists are marked wherever a page lists them: search results, band members, similar artists, and beside the albums in
  // charts and other lists. The icons always go next to the name; covers keep theirs for albums. Search suggestions
  // (transient) aren't counted. Owning some of an artist's albums doesn't mean
  // having them all, so there's no ↓ or dimming. A page that rebuilds a name drops its icons, so they're put back.
  const artistMarkers = new WeakMap();

  // The gap before the icons is a real space, which disappears when they wrap, so they start the new line flush with the
  // name. Spaces don't show between flex items, which get a margin instead (boxed).
  function createArtistMarker(pill) {
    pill.className = "lbm-pill";
    const marker = document.createElement("span");
    marker.className = "lbm lbm-artist";
    marker.append(" ", pill);
    return marker;
  }

  function markArtists(index, hrefs, artists) {
    const pending = [];
    for (const { item, key, name, link, spotifyId, mbid, transient } of artists) {
      if (!key || !name || !link) continue;
      const placed = artistMarkers.get(item);
      if (scanned.get(item) === `artist:${key}` && (!placed || placed.isConnected)) continue;
      scanned.set(item, `artist:${key}`);
      artistMarkers.delete(item);
      for (const old of item.querySelectorAll(".lbm")) old.remove();
      for (const dimmed of item.querySelectorAll(".lbm-dimmed")) dimmed.classList.remove("lbm-dimmed");
      removeMarkers(link);
      const tidalId = key.startsWith("tidal:") ? key.slice(6) : undefined;
      const appleId = key.startsWith("apple:") ? key.slice(6) : undefined;
      const deezerArtist = key.startsWith("deezer:") ? key.slice(7) : undefined;
      const found = lookupArtist(index, { name, spotifyId, tidalId, appleId, deezerId: deezerArtist, mbid });
      const owned = found && !found.unsure ? orderedOwned(found.artist, "music") : null;
      const note = owned ? { albums: found.artist.c } : null;
      if (!transient) countItem(`artist:${key}`, owned, { label: name, el: item, how: found?.how, note, artist: true });
      if (owned) pending.push({ item, name, link, owned, how: found.how, note });
    }
    // Read computed styles in one pass before inserting markers so DOM writes don't interleave with layout recalcs.
    const measured = pending.map((entry) => {
      const linkStyle = getComputedStyle(entry.link);
      const parentStyle = entry.link.parentElement ? getComputedStyle(entry.link.parentElement) : null;
      return {
        ...entry,
        fontSize: linkStyle.fontSize,
        linkBlock: !entry.link.classList.contains("lbm-slot") && entry.link.matches("a") && linkStyle.display === "block",
        parentDisplay: parentStyle?.display || "",
        parentDirection: parentStyle?.flexDirection || "",
        parentWrap: parentStyle?.flexWrap || "",
      };
    });
    for (const { item, name, link, owned, how, note, fontSize, linkBlock, parentDisplay, parentDirection, parentWrap } of measured) {
      const marker = createArtistMarker(createStrip({ owned, hrefs: hrefs.artist, how, note, artist: name }, false));
      attachMarker(link, marker, null, fontSize);
      // A name that's a block of its own (bleh's cards on Last.fm) takes the icons at its end, so they follow the name
      // and only wrap when they don't fit.
      if (!/flex|grid/.test(parentDisplay) && linkBlock) {
        link.classList.add("lbm-flow");
        link.append(marker);
      } else if (/flex|grid/.test(parentDisplay)) {
        // A box that stacks its parts would put the icons on their own line, so they go inside the name instead.
        const stacked = parentDisplay.includes("grid") || parentDirection.startsWith("column") || parentWrap === "wrap";
        if (stacked && !link.classList.contains("lbm-slot")) {
          link.classList.add("lbm-flow");
          link.append(marker);
        } else {
          marker.classList.add("lbm-boxed");
        }
      }
      artistMarkers.set(item, marker);
    }
  }

  // Spotify, Tidal, Deemix, Tidarr and Streaming Library pages mark the albums they list. Cards carry the album's link,
  // title and artists, and Spotify album IDs (or a "tidal:", "apple:" or "deezer:" key) where the page has them (enough on their own when a card
  // shows no artist); a cover big enough takes the icons, otherwise they go after the title.
  function markAlbums(index, hrefs, albums, page) {
    trackTallyPage(page);
    for (const { item, key, title, artists, link, poster, spotifyId, deezerIds, transient, ownedOnly, exact } of albums) {
      const tidalId = key?.startsWith("tidal:") ? key.slice(6) : undefined;
      const appleId = key?.startsWith("apple:") ? key.slice(6) : undefined;
      const deezerAlbum = deezerIds?.[0] || (key?.startsWith("deezer:") ? key.slice(7) : undefined);
      if (!key || !title || !(artists.length || spotifyId || tidalId || appleId || deezerAlbum) || !link || alreadyScanned(item, key)) continue;
      for (const old of item.querySelectorAll(".lbm")) old.remove();
      for (const dimmed of item.querySelectorAll(".lbm-dimmed")) dimmed.classList.remove("lbm-dimmed");
      const byId = lookupStreaming(index, { spotifyIds: [spotifyId].filter(Boolean), tidalIds: [tidalId].filter(Boolean), appleIds: [appleId].filter(Boolean), deezerIds: [deezerAlbum].filter(Boolean) });
      // Albums guessed to be by the page's artist only count on an exact artist and title.
      const byTitle = exact ? lookupGroup(index, artists.flatMap((artist) => albumKeys(artist, title))) : lookupAlbum(index, artists, [title]);
      const group = addTitleMatch(byId.group, byTitle);
      const how = byId.group ? byId.how : "artist and title";
      const owned = orderedOwned(group, "music");
      const download = wantsDownload("music", group, { artists, title, deezerIds });
      if (!transient) countItem(key, owned, { label: artists.length ? `${artists.join(", ")} – ${title}` : title, el: item, how, download });
      if (owned) placeMarker(link, owned, hrefs, how, poster, null, ownedOnly ? null : download);
      else if (!ownedOnly) placeGet(link, download, poster);
    }
  }

  // Spotify cards name their album in aria-labelledby ("card-title-spotify:album:<id>-0"). Search and home cards credit
  // the artist under the title; discography cards ("Discography", "More by …" and the full discography page) show the
  // year instead, so they take the artist their shelf's "Show all" link or the page belongs to. Your Library's cards
  // name the artist in plain text ("Album • Artist", "New releaseAlbum • Artist"). Covers in its list view are too
  // small for a row of icons, so they get a grid of smaller ones. The desktop app marks shelves as labelled sections and
  // leaves out some test IDs the web player has.
  const SPOTIFY_ENTITY_TITLE = '[data-testid="entityTitle"], [data-testid="adaptiveEntityTitle"]';

  function spotifyArtistName(id) {
    const link = document.querySelector(`main a[href="/artist/${id}"]`)?.textContent.trim();
    return link || (currentPath().startsWith(`/artist/${id}`) ? document.querySelector(SPOTIFY_ENTITY_TITLE)?.textContent.trim() || "" : "");
  }

  function spotifyShelfLink(item) {
    const shelf = item.closest('[data-testid="component-shelf"], section[aria-label]');
    return shelf?.querySelector('[data-testid="see-all-link"], a[href^="/artist/"][href*="/discography"]')?.getAttribute("href") || "";
  }

  function scanSpotify(index, hrefs) {
    const pageDiscography = currentPath().match(/^\/artist\/([A-Za-z0-9]+)\/discography/)?.[1];
    const albums = [];
    for (const item of document.querySelectorAll('[data-encore-id="card"]')) {
      const spotifyId = item.getAttribute("aria-labelledby")?.match(/spotify:album:([A-Za-z0-9]+)/)?.[1];
      if (!spotifyId) continue;
      const credited = [...item.querySelectorAll('[data-encore-id="cardSubtitle"] a[href^="/artist/"]')].map((a) => a.textContent.trim()).filter(Boolean);
      const discography = spotifyShelfLink(item).match(/^\/artist\/([A-Za-z0-9]+)\/discography/)?.[1] || pageDiscography;
      const owner = credited.length || !discography ? "" : spotifyArtistName(discography);
      const subtitle = item.querySelector('[data-encore-id="cardSubtitle"]');
      const byline = credited.length ? "" : subtitle?.textContent.match(/(?:album|single|ep|compilation)\s*•\s*(.+)$/i)?.[1].trim();
      const artists = credited.length ? credited : byline ? [...new Set([byline, ...byline.split(", ")])] : owner ? [owner] : [];
      const titleEl = item.querySelector('[data-encore-id="cardTitle"]');
      const poster = (item.querySelector('[data-testid="card-image"]') || item.querySelector("img"))?.parentElement?.parentElement;
      if (poster && poster.dataset.lbmSized !== spotifyId) {
        const width = poster.getBoundingClientRect().width;
        poster.classList.toggle("lbm-small-cover", width ? width < 64 : item.matches('[class*="card--small"]'));
        poster.dataset.lbmSized = spotifyId;
      }
      albums.push({ item, key: spotifyId, title: titleEl?.textContent.trim(), artists, link: titleEl, poster, spotifyId });
    }
    // Search's top result is its own kind of card, titled by its first link.
    const artists = [];
    for (const item of document.querySelectorAll('[data-testid="top-result-card"]')) {
      const link = item.querySelector("a[href]");
      const [, type, spotifyId] = link?.getAttribute("href").match(/^\/(album|artist)\/([A-Za-z0-9]+)/) || [];
      const card = { item, key: spotifyId, link, poster: item.querySelector('[data-testid="card-image"]')?.parentElement?.parentElement, spotifyId };
      if (type === "artist") {
        link.classList.add("lbm-line");
        artists.push({ item, key: spotifyId, name: link.textContent.trim(), link: inlineSlot(link), spotifyId });
      } else if (type) albums.push({ ...card, title: link.textContent.trim(), artists: [...item.querySelectorAll('a[href^="/artist/"]')].map((a) => a.textContent.trim()) });
    }
    // Suggestions under the search box
    for (const item of document.querySelectorAll('[data-encore-id="listRow"]')) {
      const titleEl = item.querySelector('[data-encore-id="listRowTitle"]');
      const titleLink = titleEl?.closest("a");
      const [, type, spotifyId] = titleLink?.getAttribute("href")?.match(/^\/(album|artist)\/([A-Za-z0-9]+)/) || [];
      if (!type) {
        if (scanned.delete(item)) for (const old of item.querySelectorAll(".lbm")) old.remove();
        continue;
      }
      if (scanned.get(item) === (type === "artist" ? `artist:${spotifyId}` : spotifyId)) continue;
      const title = titleLink.getAttribute("aria-label") || titleEl.textContent.trim();
      // The icons go last on the title's line, after its verified mark and any others.
      titleLink.parentElement.classList.add("lbm-line");
      const row = { item, key: spotifyId, link: inlineSlot(titleLink.parentElement), poster: null, spotifyId, transient: true };
      if (type === "artist") artists.push({ ...row, name: title });
      else albums.push({ ...row, title, artists: [...item.querySelectorAll('[data-encore-id="listRowSubtitle"] a[href^="/artist/"]')].map((a) => a.textContent.trim()) });
    }
    markAlbums(index, hrefs, [...albums, ...spicetifyAppCards()]);
    for (const item of document.querySelectorAll('[data-encore-id="card"][aria-labelledby*="spotify:artist:"]')) {
      const spotifyId = item.getAttribute("aria-labelledby").match(/spotify:artist:([A-Za-z0-9]+)/)?.[1];
      const titleEl = item.querySelector('[data-encore-id="cardTitle"]');
      if (!titleEl) continue;
      // Your Library's sidebar cards are too narrow for icons beside the name, so they go on the "Artist" line.
      const label = item.closest("#Desktop_LeftSidebar_Id") && item.querySelector('[data-encore-id="cardSubtitle"]');
      if (label) label.classList.add("lbm-line", "lbm-row");
      else titleEl.classList.add("lbm-flow");
      artists.push({ item, key: spotifyId, name: titleEl.textContent.trim(), link: inlineSlot(label || titleEl), spotifyId });
    }
    const current = currentPath().match(/^\/artist\/([A-Za-z0-9]+)/)?.[1];
    for (const link of document.querySelectorAll('[data-encore-id="cardSubtitle"] a[href^="/artist/"]')) {
      const spotifyId = link.getAttribute("href").match(/^\/artist\/([A-Za-z0-9]+)/)?.[1];
      if (spotifyId !== current) artists.push({ item: link, key: spotifyId, name: link.textContent.trim(), link, spotifyId });
    }
    // Playlists and Liked Songs only keep the rows in view on the page, so they aren't counted. The album column only marks
    // albums you have.
    if (/^\/(?:playlist|collection)\b/.test(currentPath())) {
      const tracks = [];
      for (const row of document.querySelectorAll('[data-testid="tracklist-row"], .main-trackList-trackListRow')) {
        const credits = [...row.querySelectorAll('a[href^="/artist/"]')];
        for (const link of credits) {
          const spotifyId = link.getAttribute("href").match(/^\/artist\/([A-Za-z0-9]+)/)?.[1];
          artists.push({ item: link, key: spotifyId, name: link.textContent.trim(), link, spotifyId, transient: true });
        }
        const link = row.querySelector('a[href^="/album/"]');
        const spotifyId = link?.getAttribute("href").match(/^\/album\/([A-Za-z0-9]+)/)?.[1];
        if (!spotifyId) continue;
        link.parentElement.classList.add("lbm-line");
        tracks.push({ item: link.parentElement, key: spotifyId, title: link.textContent.trim(), artists: credits.map((a) => a.textContent.trim()), link, poster: null, spotifyId, transient: true, ownedOnly: true });
      }
      markAlbums(index, hrefs, tracks);
    }
    markArtists(index, hrefs, [...artists, ...spicetifyAppArtists()]);
  }

  // TIDAL has two kinds of cards: grid items (search, collection) name their artists, and shelf cards (artist pages, home)
  // show a year instead. The desktop app's own data names those; on the web the artist page's own shelves are the
  // artist's, while "Appears on" is left unmarked. Random Library's cards inside TIDAL carry their IDs and artists.
  const TIDAL_CREDIT = '[data-test="grid-item-detail-text-title-artist"]';

  const TIDAL_ID_RE = {
    album: /\/album\/(?:[^/?]+\/)?(\d+)/,
    artist: /\/artist\/(?:[^/?]+\/)?(\d+)/,
  };

  function tidalId(link, type) {
    return link?.getAttribute("href")?.match(TIDAL_ID_RE[type])?.[1];
  }

  function tidalCredits(item) {
    return [...new Set([...item.querySelectorAll(TIDAL_CREDIT)].map((a) => a.textContent.trim()).filter(Boolean))];
  }

  const TIDAL_ARTISTS_KEY = "tidalArtistNames";
  const TIDAL_ARTISTS_LIMIT = 300;

  function tidalArtistName(id, name) {
    const names = gm.get(TIDAL_ARTISTS_KEY, {});
    if (!name || names[id] === name) return names[id] || "";
    delete names[id];
    names[id] = name;
    const ids = Object.keys(names);
    for (const old of ids.slice(0, Math.max(0, ids.length - TIDAL_ARTISTS_LIMIT))) delete names[old];
    gm.set(TIDAL_ARTISTS_KEY, names);
    return name;
  }

  function scanTidal(index, hrefs) {
    const albums = [];
    const artists = [];
    const viewAll = currentPath().match(/^\/artist\/(ARTIST_\w+)\/view-all/)?.[1];
    const pageArtist = viewAll ? new URLSearchParams(location.search).get("artistId") : tidalId({ getAttribute: () => currentPath() }, "artist");
    const pageName = pageArtist && tidalArtistName(pageArtist, viewAll ? "" : document.querySelector('[data-test="artist-name"]')?.textContent.trim());
    for (const item of document.querySelectorAll('[data-test^="album-card-"]')) {
      const id = item.dataset.test.slice("album-card-".length);
      const link = item.querySelector('a[href*="/album/"]');
      const shelf = item.closest('[data-test^="horizontal-list--"]')?.dataset.test || viewAll || "";
      const known = HOST?.albumInfo(id)?.artists || [];
      // Cards on an artist's page name no artist. "Appears on" holds others' albums, often compilations.
      const appearsOn = /ARTIST_APPEARS_ON/.test(shelf);
      const own = !pageName ? [] : appearsOn ? [pageName, "Various Artists"] : /ARTIST_/.test(shelf) ? [pageName] : [];
      const credits = known.length ? known : tidalCredits(item).length ? tidalCredits(item) : own;
      albums.push({ item, key: `tidal:${id}`, title: HOST?.albumInfo(id)?.title || link?.textContent.trim(), artists: credits, link, poster: item.firstElementChild, exact: appearsOn && credits === own });
    }
    for (const item of document.querySelectorAll('[data-test="grid-item-album"]')) {
      const link = item.querySelector('[data-test="grid-item-detail-text-title-link"]');
      const id = tidalId(link, "album");
      albums.push({ item, key: id && `tidal:${id}`, title: link?.textContent.trim(), artists: tidalCredits(item), link, poster: item.querySelector('[data-test="cell-cover"]')?.parentElement });
    }
    for (const item of document.querySelectorAll(".rl-card[data-album-id]")) {
      const credits = item.dataset.artists.split("\n").filter(Boolean);
      albums.push({ item, key: `tidal:${item.dataset.albumId}`, title: item.dataset.title, artists: credits, link: item.querySelector(".rl-title"), poster: item.querySelector(".rl-art") });
    }
    markAlbums(index, hrefs, albums);

    for (const item of document.querySelectorAll('[data-test^="artist-card-"], [data-test="grid-item-artist"]')) {
      const link = item.querySelector('[data-test="grid-item-detail-text-title-link"], [data-test^="artist-card-"] a[href*="/artist/"], a[href*="/artist/"]:not([data-test="cell-cover"])');
      const id = tidalId(link, "artist");
      // Both kinds center the name in a box that clips it, inside a row the icons can join: a grid item's link holds the
      // row, a shelf card's row holds the link.
      const box = item.matches('[data-test="grid-item-artist"]') ? link?.firstElementChild || link : link?.closest("span")?.parentElement || link?.parentElement;
      if (id) artists.push({ item, key: `tidal:${id}`, name: link.textContent.trim(), link: inlineSlot(box) });
    }
    for (const item of document.querySelectorAll(".rl-card[data-artist-id]")) {
      const name = item.querySelector(".rl-title");
      if (name) artists.push({ item, key: `tidal:${item.dataset.artistId}`, name: name.textContent.trim(), link: inlineSlot(item) });
    }
    // An album's own track list would repeat its artists on every row, and an artist's page its artist.
    const onAlbum = /^\/album\b/.test(currentPath());
    for (const link of document.querySelectorAll(TIDAL_CREDIT)) {
      const id = tidalId(link, "artist");
      const row = link.closest('[data-test^="tracklist-row"]');
      if (id && id !== pageArtist && !(row && onAlbum)) artists.push({ item: link, key: `tidal:${id}`, name: link.textContent.trim(), link, transient: Boolean(row) });
    }
    for (const link of document.querySelectorAll(".rl-artists > .rl-artist")) {
      const name = link.textContent.trim();
      artists.push({ item: link, key: symbolKey(name), name, link });
    }
    // Track lists only keep the rows in view on the page, so they aren't counted, and only mark albums you have.
    if (/^\/(?:playlist|my-collection|mix)\b/.test(currentPath())) {
      const tracks = [];
      for (const row of document.querySelectorAll('[data-test^="tracklist-row"]')) {
        const link = row.querySelector('[data-test="table-cell-album"]');
        const id = tidalId(link, "album");
        if (!id) continue;
        link.parentElement.classList.add("lbm-line");
        tracks.push({ item: link.parentElement, key: `tidal:${id}`, title: link.textContent.trim(), artists: tidalCredits(row), link, poster: null, transient: true, ownedOnly: true });
      }
      markAlbums(index, hrefs, tracks);
    }
    markArtists(index, hrefs, artists);
  }

  // Album cards from the Random Library and Release List apps, inside Spotify and in Streaming Library's copy of them.
  // The copy links each card to the album on Spotify, Tidal, Apple Music or Deezer; inside Spotify the cards carry the album's URI instead (older
  // versions of the apps carry neither, so they match by artist and title). Artist cards have no album art and are left out.
  function spicetifyAppCards() {
    const albums = [];
    for (const item of document.querySelectorAll(".rl-card")) {
      const poster = item.querySelector(".rl-card-artwork-wrapper");
      const titleEl = item.querySelector(".rl-card-title");
      if (!poster || !titleEl) continue;
      const link = titleEl.closest('a[href*="/album/"]') || titleEl.querySelector('a[href*="/album/"]') || (titleEl.matches('a[href*="/album/"]') ? titleEl : null);
      const appleId = isAppleLink(link) ? link?.href.match(/\/album\/(?:[^/]+\/)?(\d+)/)?.[1] : undefined;
      const deezerAlbum = isDeezerLink(link) ? link?.href.match(/\/album\/(\d+)/)?.[1] : undefined;
      const linked = !isAppleLink(link) && !isDeezerLink(link) ? link?.href.match(/\/album\/([A-Za-z0-9]+)/)?.[1] : undefined;
      const tidalId = isTidalLink(link) ? linked : undefined;
      const spotifyId = (!tidalId && linked) || item.dataset.uri?.match(/^spotify:album:([A-Za-z0-9]+)$/)?.[1];
      const title = titleEl.textContent.trim();
      const artists = [...item.querySelectorAll(".rl-card-artist")].map((a) => a.textContent.trim()).filter(Boolean);
      albums.push({ item, key: spotifyId || (tidalId && `tidal:${tidalId}`) || (appleId && `apple:${appleId}`) || (deezerAlbum && `deezer:${deezerAlbum}`) || `${artists.join(", ")}|${title}`, title, artists, link: titleEl, poster, spotifyId });
    }
    return albums;
  }

  function isTidalLink(link) {
    return /^https:\/\/tidal\.com\//.test(link?.href || "");
  }

  function isAppleLink(link) {
    return /^https:\/\/music\.apple\.com\//.test(link?.href || "");
  }

  function isDeezerLink(link) {
    return /^https:\/\/www\.deezer\.com\//.test(link?.href || "");
  }

  // Artist links to Tidal, Apple Music or Deezer become a "tidal:", "apple:" or "deezer:" key, which markArtists matches by artist ID.
  function appArtist(link, name) {
    const href = link?.getAttribute("href") || "";
    if (isTidalLink(link)) {
      const id = href.match(/\/artist\/([A-Za-z0-9]+)/)?.[1];
      if (id) return { key: `tidal:${id}`, spotifyId: undefined };
    }
    if (isAppleLink(link)) {
      const id = href.match(/\/artist\/(?:[^/]+\/)?(\d+)/)?.[1];
      if (id) return { key: `apple:${id}`, spotifyId: undefined };
    }
    if (isDeezerLink(link)) {
      const id = href.match(/\/artist\/(\d+)/)?.[1];
      if (id) return { key: `deezer:${id}`, spotifyId: undefined };
    }
    const id = href.match(/\/artist\/([A-Za-z0-9]+)/)?.[1];
    return { key: id || symbolKey(name), spotifyId: id };
  }

  // The artist under each album, and artist cards. Their names fill a narrow line, so their icons replace the "Artist"
  // label under the name. Inside Spotify, artist cards reuse the album cards' title and artist classes and have no link.
  function spicetifyAppArtists() {
    const artists = [];
    for (const card of document.querySelectorAll(".rl-card")) {
      const nameEl = card.querySelector(".rl-artist-name") || (card.querySelector(".rl-card-avatar-wrapper") && card.querySelector(".rl-card-title"));
      if (nameEl) {
        const label = card.querySelector(".rl-artist-label, .rl-card-artist");
        // The card's own link, not the icons' links to the artist in each library.
        const name = nameEl.textContent.trim();
        label?.classList.add("lbm-label");
        if (label) artists.push({ item: card, ...appArtist(card.querySelector(':scope > a[href*="/artist/"]'), name), name, link: inlineSlot(label) });
        continue;
      }
      const link = card.querySelector(".rl-card-artist");
      const name = link?.textContent.trim();
      if (name) artists.push({ item: link, ...appArtist(link, name), name, link });
    }
    return artists;
  }

  // Streaming Library's albums, Discover and Release List tabs. Tabs switch by the URL's hash, so each tab gets its own
  // page count.
  function scanSpicetifyLibrary(index, hrefs) {
    markAlbums(index, hrefs, spicetifyAppCards(), currentPath() + location.hash);
    markArtists(index, hrefs, spicetifyAppArtists());
  }

  // Deemix puts icons drawn as text ("explicit") and tags such as "NEW" inside its titles, and MusicBrainz userscripts
  // add links inside Bandcamp's titles and band name, so only an element's own text counts.
  function ownText(el) {
    return [...(el?.childNodes || [])].filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.textContent).join("").trim();
  }

  // Table rows put the icons inside the title, after its text and tags, so they share the title's line.
  function inlineSlot(titleEl) {
    let slot = titleEl.querySelector(":scope > .lbm-slot");
    if (!slot) {
      slot = document.createElement("span");
      slot.className = "lbm-slot";
      titleEl.append(slot);
    }
    return slot;
  }

  // Search, chart and favorites cards show the cover with the title and "by Artist - 12 tracks" under it; artist
  // pages list albums in a table, with the artist in the page heading.
  function scanDeemix(index, hrefs) {
    const albums = [];
    for (const item of document.querySelectorAll(".release")) {
      const key = item.querySelector('[data-link*="/album/"]')?.dataset.link;
      const link = item.querySelector(".primary-text");
      const artist = item.querySelector(".secondary-text")?.textContent.replace(/^\s*by\s+/i, "").replace(/\s+-\s+\d+\s+tracks?\s*$/i, "").trim();
      albums.push({ item, key, title: ownText(link), artists: artist ? [artist] : [], link, poster: item.querySelector(".cover-container") });
    }
    const pageArtist = currentPath().startsWith("/artist/") ? document.querySelector("h1")?.textContent.trim() : "";
    for (const item of document.querySelectorAll("tbody tr")) {
      const key = item.querySelector('[data-cm-link*="/album/"]')?.dataset.cmLink;
      const titleEl = item.querySelector('td[role="link"] > div > span');
      albums.push({ item, key, title: ownText(titleEl), artists: pageArtist ? [pageArtist] : [], link: titleEl && inlineSlot(titleEl), poster: null });
    }
    markAlbums(index, hrefs, albums);
    const artists = [];
    for (const item of document.querySelectorAll(".release")) {
      const key = item.querySelector('[data-link*="/artist/"]')?.dataset.link;
      const link = item.querySelector(".primary-text");
      if (key && link) artists.push({ item, key, name: ownText(link), link: inlineSlot(link) });
      const byline = item.querySelector(".secondary-text");
      const name = byline?.textContent.match(/^\s*by\s+(.+?)(?:\s+-\s+\d+\s+tracks?)?\s*$/i)?.[1];
      if (name) artists.push({ item: byline, key: symbolKey(name), name, link: inlineSlot(byline) });
    }
    // Search's top result.
    for (const poster of document.querySelectorAll('[role="link"] > .cover-container:has([data-link*="/artist/"])')) {
      const item = poster.parentElement;
      const link = item.querySelector(":scope > p");
      if (link) artists.push({ item, key: poster.querySelector("[data-link]").dataset.link, name: ownText(link), link: inlineSlot(link) });
    }
    markArtists(index, hrefs, artists);
  }

  // Album cards link the cover and the title to the album, with the artists as buttons after "by".
  function scanTidarr(index, hrefs) {
    const current = currentPath().match(/^\/album\/(\d+)/)?.[1];
    const albums = [];
    for (const item of document.querySelectorAll(".MuiCard-root")) {
      const links = [...item.querySelectorAll('a[href^="/album/"]')];
      const key = links[0]?.getAttribute("href");
      if (!key || key === `/album/${current}`) continue;
      const track = !links.some((a) => a.querySelector("strong")) && item.querySelector('a[href^="/track/"]');
      if (track) {
        const credits = [...item.querySelectorAll('a[href^="/artist/"]')].map((a) => a.textContent.trim()).filter(Boolean);
        links[0].parentElement.classList.add("lbm-line");
        albums.push({ item, key, title: links[0].textContent.trim(), artists: credits, link: links[0], poster: null, transient: true, ownedOnly: true });
        continue;
      }
      const title = links.map((a) => a.querySelector("strong")).find(Boolean);
      const poster = links.find((a) => a.querySelector("img") && !a.querySelector(".MuiAvatar-root"));
      const artists = [...item.querySelectorAll(".MuiTypography-subtitle2 button")].map((button) => button.textContent.trim()).filter(Boolean);
      albums.push({ item, key, title: title?.textContent.trim(), artists, link: title?.closest("a"), poster });
    }
    markAlbums(index, hrefs, albums);
    const artists = [];
    for (const image of document.querySelectorAll('a[href^="/artist/"]:has(> .MuiAvatar-root)')) {
      const item = image.closest('[data-testid="item"]') || image.parentElement.parentElement;
      const key = image.getAttribute("href");
      const name = item.querySelector(`a[href="${key}"] strong`);
      artists.push({ item, key, name: name?.textContent.trim(), link: name?.closest("a") });
    }
    const pageArtist = currentPath().startsWith("/artist/") ? document.querySelector("h1.MuiTypography-root")?.textContent.trim() : "";
    for (const link of document.querySelectorAll(".MuiCard-root .MuiTypography-subtitle2 button")) {
      const name = link.textContent.trim();
      if (name !== pageArtist) artists.push({ item: link, key: symbolKey(name), name, link });
    }
    for (const link of document.querySelectorAll('.MuiCard-root:has(a[href^="/track/"]) a[href^="/artist/"]')) {
      const name = link.textContent.trim();
      if (name && name !== pageArtist) artists.push({ item: link, key: link.getAttribute("href"), name, link: inlineSlot(link), transient: true });
    }
    markArtists(index, hrefs, artists);
  }

  // Discogs draws a missing cover as a placeholder box: in search with hidden text ("Cover art missing: …") that isn't a
  // title, in collections as an icon with no text.
  const COVER = "img, .hifi-catalog-image-placeholder, [class*='_fallback_']";
  const coverOf = (el) => el.querySelector(COVER);

  // Most sites link each item from a URL that names it. keyOf(url) names the item (null for other links), and
  // find(index, link, key, label) returns { group, how, item }, where label is the item's title from the link or its
  // cover and item describes it for the ↓ download links. A site can also return the cover box the icons go in.
  // Rows and cards often link an item from both its cover and its title; only one gets a marker: a cover big enough
  // to hold the icons in its corner, otherwise the title. Links remember which item they were marked for, since
  // single-page sites reuse them for other items.
  const DEEZER_ID_RE = {
    album: /^\/(?:[a-z]{2}\/)?album\/([0-9]+)/,
    artist: /^\/(?:[a-z]{2}\/)?artist\/([0-9]+)/,
  };

  function deezerId(link, type) {
    return link?.getAttribute("href")?.match(DEEZER_ID_RE[type])?.[1];
  }

  // Deezer names the parts of its cards and track rows in data-testid. Cards cut their text off after two lines, so a
  // line that gets icons grows instead. Rows only stay on the page while in view, so they aren't counted, and only mark
  // albums you have.
  function scanDeezer(index, hrefs) {
    const current = currentPath().match(/^\/(?:[a-z]{2}\/)?artist\/(\d+)/)?.[1];
    const albums = [];
    const artists = [];
    const addArtist = (link, item, transient = false) => {
      const id = deezerId(link, "artist");
      if (!id || id === current || !link.textContent.trim()) return;
      link.parentElement.classList.add(transient ? "lbm-row" : "lbm-flow");
      artists.push({ item, key: `deezer:${id}`, name: link.textContent.trim(), link, transient });
    };
    for (const item of document.querySelectorAll('[data-testid="album_thumbnail"], [data-testid="album_top_result_block"]')) {
      const link = item.querySelector('[data-testid="thumbnail-title"], [data-testid="album_top_result_title"] a');
      const id = deezerId(link, "album");
      const credits = [...item.querySelectorAll('a[href*="/artist/"]')].filter((a) => a.textContent.trim());
      const poster = item.matches('[data-testid="album_thumbnail"]') ? item.firstElementChild : item.querySelector('[data-testid="album_top_result_cover"]');
      albums.push({ item, key: id && `deezer:${id}`, title: link?.textContent.trim(), artists: credits.map((a) => a.textContent.trim()), link, poster, deezerIds: [id] });
      for (const credit of credits) addArtist(credit, credit);
    }
    for (const link of document.querySelectorAll('[data-testid="artist_thumbnail"] [data-testid="thumbnail-title"], [data-testid="artist_top_result_title"] a, aside h2 > a[href*="/artist/"]')) {
      addArtist(link, link.closest('[data-testid="artist_thumbnail"]') || link);
    }
    markAlbums(index, hrefs, albums);

    const tracks = [];
    for (const link of document.querySelectorAll('a[data-testid="album"]')) {
      const row = link.closest('[role="row"]');
      const id = deezerId(link, "album");
      if (!row || !id) continue;
      const credits = [...row.querySelectorAll('a[data-testid="artist"]')].map((a) => a.textContent.trim());
      link.parentElement.classList.add("lbm-line", "lbm-row");
      tracks.push({ item: link.parentElement, key: `deezer:${id}`, title: link.textContent.trim(), artists: credits, link, poster: null, transient: true, ownedOnly: true });
    }
    markAlbums(index, hrefs, tracks);
    for (const link of document.querySelectorAll('[role="row"] a[data-testid="artist"]')) addArtist(link, link, true);
    markArtists(index, hrefs, artists);
  }

  function linkText(link) {
    const cover = coverOf(link);
    if (cover && cover.tagName !== "IMG") return "";
    return cover?.alt?.trim() || link.textContent.replace(/\s+/g, " ").trim();
  }

  function linkTwins(link, selector, key, keyOf, skip) {
    let row = link.parentElement;
    for (let depth = 0; row && depth < 4; depth++, row = row.parentElement) {
      const twins = [...row.querySelectorAll(selector)].filter((other) => {
        const url = other !== link && !other.closest(skip) && linkUrl(other);
        return url && keyOf(url) === key;
      });
      if (twins.length) return twins;
    }
    return [];
  }

  function bigCover(el) {
    const img = coverOf(el);
    const box = img?.tagName === "IMG" ? img : img?.parentElement;
    return !!img && (Number(img.getAttribute("width")) || box?.getBoundingClientRect?.().width || el.parentElement?.getBoundingClientRect?.().width || 0) >= 100;
  }

  function preferredLink(link, twins) {
    const cover = (el) => !!coverOf(el);
    const titles = twins.filter((twin) => !cover(twin) && twin.textContent.trim());
    if (cover(link)) return bigCover(link) || !titles.length;
    // An empty link (a cover with no art) never carries the marker while the item has a title link.
    if (!link.textContent.trim()) return !titles.length && !twins.some(cover);
    return !twins.some(bigCover) && !titles.some((twin) => twin.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING);
  }

  function linkScanner(selector, kind, keyOf, find, exclude = "") {
    const skip = `#library-badges, .lbm, [aria-hidden='true']${exclude ? `, ${exclude}` : ""}`;
    return (index, hrefs) => {
      trackTallyPage();
      const current = keyOf(new URL(location.href));
      for (const link of document.querySelectorAll(selector)) {
        const url = linkUrl(link);
        const key = url?.hostname === location.hostname ? keyOf(url) : null;
        if (!key || key === current || link.closest(skip) || alreadyScanned(link, key)) continue;
        removeMarkers(link);
        const twins = linkTwins(link, selector, key, keyOf, skip);
        if (twins.some((twin) => marked.has(twin)) || !preferredLink(link, twins)) continue;
        marked.add(link);
        const named = [link, ...twins].filter((el) => !coverOf(el) && el.textContent.trim());
        const label = [...named, link, ...twins].map(linkText).find(Boolean) || "";
        const found = find(index, link, key, label);
        if (found?.skip) continue;
        const owned = orderedOwned(found?.group, kind);
        const download = wantsDownload(kind, found?.group, found?.item);
        const note = owned ? ownedNote(kind, found.group, found.item) : null;
        countItem(key, owned, { label: found?.label || label, el: link, how: found?.how, download, note });
        const at = found?.slot || link;
        if (at !== link) removeMarkers(at);
        if (found?.cover) removeMarkers(found.cover);
        if (owned) placeMarker(at, owned, hrefs, found.how, found.cover, note, download);
        else placeGet(at, download, found.cover);
      }
    };
  }

  // A release group's table lists every version of one album; its "Format" column says which are digital.
  function scanMusicBrainzReleases(index, hrefs) {
    if (!currentPath().startsWith("/release-group/")) return;
    const table = document.querySelector("#content table.tbl");
    if (!table) return;
    const format = [...table.querySelectorAll("thead th")].findIndex((th) => th.textContent.trim() === "Format");
    const versions = [];
    for (const row of table.querySelectorAll("tbody tr")) {
      const link = [...row.querySelectorAll('a[href^="/release/"]')].find((a) => a.textContent.trim());
      if (!link) continue;
      const title = link.textContent.trim();
      versions.push({
        link,
        title,
        edition: `${title} ${row.querySelector(".comment")?.textContent || ""}`,
        id: link.getAttribute("href").match(/\/release\/([0-9a-f-]{36})/)?.[1],
        digital: /^(?:\d+×)?Digital Media$/.test(row.children[format]?.textContent.trim() || ""),
      });
    }
    if (alreadyScanned(table, String(versions.length))) return;
    for (const old of table.querySelectorAll(".lbm")) old.remove();
    const album = parseMusicBrainz();
    if (!album || !versions.length) return;
    const group = addTitleMatch(lookupGroup(index, [...album.mbids, ...versions.map((version) => version.id)].map((id) => `mb:${id}`)), lookupAlbum(index, album.artists, [album.title]));
    markVersions(group, album.title, versions, hrefs);
  }

  function scanMusicBrainz(index, hrefs) {
    scanMusicBrainzReleases(index, hrefs);
    musicBrainzLinks(index, hrefs);
    markArtists(index, hrefs, musicBrainzArtists());
  }

  // Artist search results, tags, an artist's relationships, and the artists credited in tables of releases or recordings.
  function musicBrainzArtists() {
    if (/^\/(?:recording|work|event)\//.test(currentPath())) return [];
    // Release and release group pages mark the artists they credit, apart from the album's own.
    const own = new Set([...document.querySelectorAll('.releaseheader .subheader a[href*="/artist/"], .rgheader .subheader a[href*="/artist/"]')].map((a) => a.getAttribute("href").match(/[0-9a-f-]{36}/)?.[0]));
    const artists = [];
    for (const link of document.querySelectorAll('#content a[href*="/artist/"]')) {
      const url = linkUrl(link);
      const mbid = url?.hostname === location.hostname && !url.search && url.pathname.match(/^\/artist\/([0-9a-f-]{36})$/)?.[1];
      if (!mbid || own.has(mbid) || currentPath().includes(mbid) || link.closest(".artistheader, .releaseheader, .rgheader, .tabs, .annotation, .lbm")) continue;
      artists.push({ item: link, key: mbid, name: link.textContent.trim(), link, mbid });
    }
    return artists;
  }

  const musicBrainzLinks = linkScanner('a[href*="/release-group/"], a[href*="/release/"]', "music",
    (url) => (currentPath().startsWith("/release-group/") && url.pathname.startsWith("/release/") ? null : url.pathname.match(/^\/release(?:-group)?\/([0-9a-f-]{36})\/?$/)?.[1]),
    (index, link, mbid, label) => {
      if (currentPath().includes(mbid) || document.querySelector(`.releaseheader a[href*="${mbid}"]`)) return { skip: true };
      // Search, label and similar tables name the artist in each row; artist pages only in the header.
      const rowArtists = [...(link.closest("tr")?.querySelectorAll('a[href*="/artist/"]') || [])].map((a) => a.textContent.trim());
      const header = document.querySelector(".artistheader h1 a, .rgheader .subheader a[href*='/artist/']")?.textContent.trim();
      const artists = [...new Set([...rowArtists, header].filter(Boolean))];
      const item = { artists, title: label };
      const named = artists.length ? `${artists[0]} – ${label}` : label;
      const byId = lookupGroup(index, [`mb:${mbid}`]);
      if (byId) return { group: byId, how: "MusicBrainz ID", label: named, item };
      return { group: artists.length ? lookupAlbum(index, artists, [label]) : null, how: "artist and title", label: named, item };
    }, ".releaseheader, .rgheader");

  // Album of the Year blocks show the artist above the title, artist pages and "More by" on album pages only in the header, and chart rows
  // "Artist - Title" in one link. Links to an album's lists, reviews and comments are left alone: only its own page ends in ".php".
  const aotyAlbums = linkScanner('a[href^="/album/"][href*=".php"]', "music",
    (url) => url.pathname.match(/^\/album\/(\d+)-/)?.[1],
    (index, link, id, label) => {
      const block = link.closest(".albumBlock, .albumListRow, .listSummaryRow, .listItemSmall") || (link.querySelector(".albumTitle") && link);
      let title = (block?.querySelector(".albumTitle a") || block?.querySelector(".albumTitle"))?.textContent.trim() || label;
      let artist = block?.querySelector(".artistTitle")?.textContent.trim() || document.querySelector(".artistHeadline, .albumHeadline .artist")?.textContent.trim();
      if (!artist && title.includes(" - ")) [artist, title] = [title.slice(0, title.indexOf(" - ")), title.slice(title.indexOf(" - ") + 3)];
      const artists = artist ? artistVariants({ artist }) : [];
      // The cover box holds the icons even when the cover is hidden behind a lock.
      const cover = block?.querySelector(".image, .albumListCover, .listSummaryCover") || undefined;
      const titleLine = !cover && !coverOf(link) && link.querySelector(".albumTitle");
      if (titleLine) titleLine.classList.add("lbm-flow");
      return { group: artists.length ? lookupAlbum(index, artists, [title]) : null, how: "artist and title", item: { artists, title }, cover, slot: titleLine ? inlineSlot(titleLine) : null };
    });

  // Related artists, search results and other artist cards, the members and related projects in an artist page's
  // details, and the artist above or under each album. Some lists and sidebars name the artist without linking them, so
  // artists are counted by name. Artist images are round, so the icons go after the name.
  function scanAoty(index, hrefs) {
    aotyAlbums(index, hrefs);
    const artistId = (link) => linkUrl(link)?.pathname.match(/^\/artist\/(\d+)-[^/]*\/$/)?.[1];
    const pageArtist = document.querySelector(".artistHeadline")?.textContent.trim();
    const artists = [];
    const addArtist = (item, link, slot) => {
      const name = item.textContent.trim();
      if (link ? artistId(link) : name) artists.push({ item, key: symbolKey(name), name, link: slot });
    };
    for (const link of document.querySelectorAll('.artistBlock .name a, .artistBlockDetailed .name a, .artistTopBox .detailRow a[href^="/artist/"]')) addArtist(link, link, link);
    // An album page's credits (producers, writers, featured artists), apart from the album's own artist.
    if (currentPath().startsWith("/album/")) {
      const own = new Set([...document.querySelectorAll('.albumHeadline .artist a[href^="/artist/"]')].map(artistId));
      for (const link of document.querySelectorAll('.albumTopBox.info .detailRow a[href^="/artist/"], .trackListTable .featuredArtists a[href^="/artist/"]')) {
        if (!own.has(artistId(link))) addArtist(link, link, link);
      }
    }
    for (const title of document.querySelectorAll('.artistTitle, .albumListRow a[href^="/artist/"]')) {
      const links = title.matches("a") ? [title] : [...title.querySelectorAll('a[href^="/artist/"]')];
      const outer = title.closest('a[href^="/artist/"]');
      if (links.length) {
        for (const link of links) if (!currentPath().startsWith(`/artist/${artistId(link)}-`)) addArtist(link, link, link);
      } else if (outer ? !currentPath().startsWith(`/artist/${artistId(outer)}-`) : title.textContent.trim() !== pageArtist) {
        addArtist(title, outer, inlineSlot(title));
      }
    }
    markArtists(index, hrefs, artists);
  }

  // The Fork's and The Drop's cards and list rows aren't links; each carries the review's ID, artist and title. Filters
  // re-render the grid without changing the address, so the count starts over once an item it counted is gone.
  function scanFork(index, hrefs) {
    if ([...tally.items.values()].some((item) => !item.el?.isConnected)) {
      resetTally();
      scanned = new WeakMap();
    }
    const credits = [];
    for (const card of document.querySelectorAll(".album-card[data-album-id], .list-row[data-album-id]")) {
      const id = card.dataset.albumId;
      if (alreadyScanned(card, id)) continue;
      // List rows put the Best New Music tag inside the artist cell.
      const artistCell = card.querySelector(".album-artist, .list-artist");
      const artist = [...(artistCell?.childNodes || [])].filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.textContent).join("").trim();
      const titleCell = card.querySelector(".album-title, .list-album");
      const title = titleCell?.textContent.trim();
      if (!artist || !title) continue;
      const cover = card.querySelector(".album-cover");
      let link = cover;
      if (!cover) {
        link = titleCell.querySelector(":scope > .lbm-after") || titleCell.appendChild(document.createElement("span"));
        link.className = "lbm-after";
      }
      removeMarkers(link);
      const artists = artistVariants({ artist });
      const item = { artists, title };
      const group = lookupAlbum(index, artists, [title]);
      const owned = orderedOwned(group, "music");
      const download = wantsDownload("music", group, item);
      const note = owned ? ownedNote("music", group, item) : null;
      countItem(id, owned, { label: `${artist} – ${title}`, el: card, how: "artist and title", download, note });
      if (owned) placeMarker(link, owned, hrefs, "artist and title", cover, note, download);
      else placeGet(link, download, cover);
      credits.push({ item: artistCell, key: symbolKey(artist), name: artist, link: inlineSlot(artistCell) });
    }
    markArtists(index, hrefs, credits);
  }

  // Pages that swap their results without reloading start a new count when the address changes. Items that stay on
  // the page, such as YouTube's home page when you come back to it, are scanned again so they're counted again.
  let tallyPage = "";

  function trackTallyPage(page = currentPath() + location.search) {
    if (page === tallyPage) return;
    tallyPage = page;
    resetTally();
    scanned = new WeakMap();
    marked = new WeakSet();
  }

  // YouTube reuses thumbnail elements for other videos as you browse, so each thumbnail remembers which video it was marked for.
  // The hover preview covers the thumbnail, so it gets its own marker, but the thumbnail is the one the counter lists.
  function scanYoutube(index, hrefs) {
    trackTallyPage();
    const seen = new WeakSet();
    for (const link of document.querySelectorAll('a[href*="/watch?v="], a[href^="/shorts/"]')) {
      const href = link.getAttribute("href");
      const video = href.match(/[?&]v=([\w-]{11})/)?.[1] || href.match(/^\/shorts\/([\w-]{11})/)?.[1];
      const preview = link.closest("ytd-video-preview");
      // The preview's player has its own link inside the preview's. Marking both made each pass redraw them, without end.
      if (preview && link.closest(".html5-video-player")) continue;
      if (!video || !(preview || link.querySelector("img")) || link.closest("ytd-browse[hidden], ytd-search[hidden], ytd-watch-flexy[hidden]")) continue;
      const renderer = link.closest("ytd-rich-item-renderer, ytd-video-renderer, ytd-compact-video-renderer, ytd-grid-video-renderer, ytd-playlist-video-renderer") || link.closest("yt-lockup-view-model");
      const poster = link.closest("ytd-thumbnail") || link.querySelector("ytd-thumbnail, yt-thumbnail-view-model") || link;
      const target = renderer || poster;
      if (seen.has(target)) continue;
      seen.add(target);
      const group = lookupGroup(index, [`youtube:${video}`]);
      const owned = orderedOwned(group, "videos");
      const oldMarkers = target.querySelectorAll(".lbm");
      if (alreadyScanned(target, video) && oldMarkers.length === (owned ? 1 : 0)) continue;
      if (renderer) {
        oldMarkers.forEach((marker) => marker.remove());
        renderer.querySelectorAll(".lbm-dimmed").forEach((element) => element.classList.remove("lbm-dimmed"));
      } else {
        removeMarkers(link);
      }
      const label = renderer?.querySelector("#video-title, h3, .yt-lockup-metadata-view-model__title")?.textContent.trim() || link.title || video;
      const note = owned ? ownedNote("videos", group, null) : null;
      if (!preview) countItem(video, owned, { label, el: link, how: "video ID", note });
      if (owned) {
        placeMarker(link, owned, hrefs, "video ID", poster, note, wantsDownload("videos", group, { title: label }));
      }
    }
  }

  // Loads the index, scans list pages (when the site has a scanner), and calls onIndex for the page's own badges.
  // Sites that change pages without reloading call this once per page, but only one observer rescans the page.
  let markerIndex = null;
  let markerObserver = null;

  async function startMarkers(s, kind, scan, onIndex) {
    const hasSources = INDEX_SOURCES[kind].some(([, server]) => server.configured(s));
    const hasActions = kind === "music"
      ? configuredCodes(s, [["d", deemix], ["t", tidarr], ["k", slskd], ["c", bandcamp]]).length > 0
      : kind === "films" && (radarr.configured(s) || sonarr.configured(s));
    if (!hasSources && !hasActions) return;
    const machine = plex.configured(s) ? await plex.machine(s).catch(() => "") : "";
    const hrefs = makeHrefs(s, machine);
    tally.hrefs = hrefs;
    tally.settings = s;
    tally.kind = kind;
    // A site's markup changing shouldn't take the page's badges or later rescans down with it.
    const rescan = (index) => {
      if (!scan) return;
      try {
        scan(index, hrefs);
        renderTally();
      } catch (error) {
        console.warn(`[Library Badges] Scanning this page failed: ${error.message}`);
      }
    };

    if (scan && !document.getElementById("library-badges-marks")) {
      const style = document.createElement("style");
      style.id = "library-badges-marks";
      style.textContent = MARK_STYLE + (s.displayListIcons === "off" ? ".lbm:not(.lbm-get), .lbm-have, .lbm-have + .lbm-sep { display: none !important; }" : "");
      document.head.append(style);
    }

    const refresh = (fresh) => {
      for (const root of [document, ...watchedRoots]) for (const marker of root.querySelectorAll(".lbm")) marker.remove();
      for (const dimmed of document.querySelectorAll(".lbm-dimmed")) dimmed.classList.remove("lbm-dimmed");
      scanned = new WeakMap();
      marked = new WeakSet();
      resetTally();
      rescan(fresh);
    };
    if (kind === "films" && scan) {
      const reloadArr = () => loadArrItems(s, () => markerIndex && refresh(markerIndex));
      reloadArr();
      if (!markerObserver) document.addEventListener("visibilitychange", () => document.hidden || reloadArr());
    }
    const emptyIndex = (errors = {}) => ({ entries: {}, groups: [], titlesByArtist: {}, artists: { list: [], entries: {} }, markers: {}, errors });
    const failedIndex = (error) => {
      console.warn(`[Library Badges] Loading the index failed: ${error.message}`);
      return emptyIndex(Object.fromEntries(INDEX_SOURCES[kind].map(([code]) => [code, error.message])));
    };
    const showPage = (shown) => {
      try {
        onIndex?.(shown, hrefs);
      } catch (error) {
        console.warn(`[Library Badges] Showing this page's badges failed: ${error.message}`);
      }
    };
    const index = hasSources ? await loadIndex(s, kind, (rebuilt) => {
      markerIndex = rebuilt;
      refresh(rebuilt);
      showPage(rebuilt);
    }).catch(failedIndex) : emptyIndex();
    if (scan) markerIndex = index;
    rescan(index);
    showPage(index);
    if (!scan || markerObserver) return;

    const OWN_NODES = ".lbm, .lbm-slot, .lbm-after, #library-badges, #library-badges-tally, #library-badges-card";
    const isOwnNode = (node) => node instanceof Element && (node.matches(OWN_NODES) || !!node.closest(OWN_NODES));
    const hasRelevantMutation = (records) =>
      records.some((record) => {
        if (record.target instanceof Element && record.target.closest(OWN_NODES)) return false;
        for (const node of record.addedNodes) if (!isOwnNode(node)) return true;
        for (const node of record.removedNodes) if (!isOwnNode(node)) return true;
        return false;
      });
    let timer = null;
    const schedule = (records) => {
      if (Array.isArray(records) && !hasRelevantMutation(records)) return;
      if (timer || document.hidden) return;
      timer = setTimeout(() => {
        timer = null;
        rescan(markerIndex);
      }, 50);
    };
    markerObserver = new MutationObserver(schedule);
    for (const root of [document.body, ...watchedRoots]) markerObserver.observe(root, { childList: true, subtree: true });
    document.addEventListener("visibilitychange", schedule);
  }

  // ---------------------------------------------------------------------------
  // Badges
  // ---------------------------------------------------------------------------
  const STYLE = `
    :host { all: initial; display: block; }
    .row { display: flex; flex-wrap: wrap; gap: 8px; padding: 10px 0 14px; font: 600 12px/1 system-ui, -apple-system, "Segoe UI", sans-serif; }
    .row.artist { padding: 6px 0 10px; }
    .row.narrow { gap: 6px; }
    .row.narrow :is(.note, .name, .count) { display: none; }
    .row.narrow .group { flex-wrap: wrap; padding: 0 3px 0 8px; border-radius: 14px; }
    .row.narrow .group a { padding: 0 4px !important; }
    .group { display: inline-flex; align-items: center; min-height: 28px; box-sizing: border-box; padding: 0 4px 0 11px; gap: 2px; border-radius: 999px; border: 1px solid #4b5563;
      background: #151821; color: #9ca3af; letter-spacing: normal; white-space: nowrap; }
    .group a { display: inline-flex; align-items: center; gap: 6px; min-height: 26px; padding: 0 7px; border-radius: 999px; color: #e5e7eb; text-decoration: none; white-space: nowrap; }
    .group a:has(.count) { gap: 4px; }
    .group a[href]:hover { background: #283040; }
    a:focus-visible, button:focus-visible { outline: 2px solid #10b981; outline-offset: 1px; }
    svg { width: 14px; height: 14px; flex: none; }
    .count { font-weight: 500; color: #9ca3af; }
    .note { padding-right: 7px; font-weight: 500; line-height: 1.3; color: #9ca3af; white-space: normal; }
    .pill { padding: 0 11px; }
    .pill a { padding: 0; }
    .pill a[href]:hover { background: none; color: #fff; }
    .pill .note { padding: 0; }
    .first { margin-right: 3px; padding-right: 9px !important; }
    .first:not(:last-child) { border-right: 1px solid #374151; border-radius: 999px 0 0 999px; }
    .checking { opacity: 0.7; }
    .owned { border-color: #10b981; background: #10291f; color: #e5e7eb; }
    .owned .note, .owned .count { color: #a7b9b1; }
    .missing svg { filter: grayscale(1); opacity: 0.6; }
    .missing a:hover svg { filter: none; opacity: 1; }
    .error { border-color: #f87171; color: #f87171; }
    .maybe { border-style: dashed; border-color: #fbbf24; color: #fbbf24; }
    .setup { font: inherit; padding: 0 12px; color: #e5e7eb; cursor: pointer; border-color: #10b981; }
  `;
  const BADGE_GROUPS = [["owned", "In library"], ["maybe", "Not sure"], ["checking", "Checking"], ["missing", "Not in"], ["error", "Error"], ["action", "Get"]];
  const BADGE_VERBS = { owned: "Open", maybe: "Check", missing: "Search", action: "Open" };

  function createBadgeHost(anchor, position, hostId) {
    document.getElementById(hostId)?.remove();
    const host = document.createElement("div");
    host.id = hostId;
    const shadow = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = STYLE;
    const row = document.createElement("div");
    row.className = "row";
    shadow.append(style, row);
    anchor.insertAdjacentElement(position, host);
    return row;
  }

  // Badges are grouped by answer: the libraries that have the item, those that don't, and where to get it. Radarr and
  // Sonarr keep a badge of their own for their state.
  function createBadgeRow(anchor, position = "afterend", hostId = "library-badges") {
    const row = createBadgeHost(anchor, position, hostId);
    const badges = [];
    const badgeLink = (badge) => {
      const link = outLink(badge.href, badge.title);
      link.append(iconSvg(badge.code));
      return link;
    };
    const noteOf = (text) => {
      const note = document.createElement("span");
      note.className = "note";
      note.textContent = text;
      return note;
    };
    const render = () => {
      if (row.contains(card.anchor)) closeCard();
      const parts = [];
      for (const [state, name] of BADGE_GROUPS) {
        const group = badges.filter((badge) => badge.state === state && !badge.own);
        if (!group.length) continue;
        const box = document.createElement("span");
        box.className = `group ${state}`;
        box.setAttribute("role", "group");
        box.append(name);
        const shown = state === "error" || state === "action" ? group : collapseLocal(group, (b) => b.code);
        const localNames = group.filter((b) => LOCAL_CODES.has(b.code)).map((b) => SERVER_NAMES[b.code]);
        const localNote = group.find((b) => LOCAL_CODES.has(b.code) && b.note)?.note || "";
        const localShort = group.find((b) => LOCAL_CODES.has(b.code) && b.short)?.short || "";
        const noteFor = (badge) => badge?.note || (LOCAL_CODES.has(badge?.code) ? localNote : "");
        const shortFor = (badge) => (badge?.short !== null && badge?.short !== undefined ? badge.short : "") || (LOCAL_CODES.has(badge?.code) ? localShort : "");
        shown.forEach((badge, i) => {
          const title = LOCAL_CODES.has(badge.code) && localNames.length > 1
            ? badge.title.replace(SERVER_NAMES[badge.code], localNames.join(", "))
            : badge.title;
          const link = badgeLink({ ...badge, title });
          const count = badge.short !== null ? shortFor(badge) : "";
          if (count) {
            const span = document.createElement("span");
            span.className = "count";
            span.textContent = count;
            link.append(span);
          }
          if (state === "action" && !i) {
            const label = document.createElement("span");
            label.className = "name";
            label.textContent = SERVER_NAMES[badge.code];
            link.className = "first";
            link.append(label);
          }
          box.append(link);
          // Libraries that say the same thing share one note, after the last of them.
          const note = badge.short === null ? noteFor(badge) : "";
          if (state !== "action" && note && noteFor(shown[i + 1]) !== note) box.append(noteOf(note));
        });
        if (state !== "checking") {
          attachCard(box, () => ({
            sections: [group.map(({ code, href, note, title, verb }) => ({ code, href, state, verb: verb || BADGE_VERBS[state], detail: state === "maybe" || state === "error" ? title : state === "action" ? "" : note }))],
            foot: state === "owned" && group[0].how ? `Matched by ${group[0].how}` : "",
          }));
        }
        parts.push(box);
      }
      for (const badge of badges.filter(({ own }) => own)) {
        const box = document.createElement("span");
        box.className = `group pill ${badge.state}`;
        const link = badgeLink(badge);
        link.title = badge.title;
        link.append(SERVER_NAMES[badge.code], ...(badge.note ? [noteOf(badge.note)] : []));
        if (badge.state !== "error") link.addEventListener("click", expireArrItems);
        box.append(link);
        parts.push(box);
      }
      row.replaceChildren(...parts);
    };
    return (code) => {
      const badge = { code, own: code === "r" || code === "o", state: "checking", href: null, title: `Checking ${SERVER_NAMES[code]}…`, note: "", short: null, how: "", verb: "" };
      badges.push(badge);
      render();
      return (state, { href = null, title = "", note = "", short = null, how = "", verb = "" } = {}) => {
        Object.assign(badge, { state, href, title, note, short, how, verb });
        render();
      };
    };
  }

  function showSetup(anchor) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "group setup";
    button.textContent = "⚙ Set up Library Badges";
    button.title = "No servers are configured yet. Click to open the settings.";
    button.addEventListener("click", openSettings);
    createBadgeHost(anchor, "afterend", "library-badges").append(button);
  }

  function configuredCodes(s, list) {
    return list.filter(([, server]) => server.configured(s)).map(([code]) => code);
  }

  // Release pages use the same library index as list pages. The page's Spotify link finds the album among your saved
  // Spotify albums and every service grouped with it; otherwise artist and title decide.
  function runAlbumPage(s, album, scan) {
    const libraries = configuredCodes(s, INDEX_SOURCES.music);
    const downloads = albumDownloaders(s);
    if (!libraries.length && !downloads.length) return showSetup(album.anchor);

    const addBadge = createBadgeRow(album.anchor, album.position);
    const setters = libraries.map((code) => [code, addBadge(code)]);
    for (const code of downloads) {
      const exact = (code === "d" && album.deezerIds[0]) || (code === "t" && album.tidalIds[0]);
      addBadge(code)("action", {
        href: SERVERS[code].link(s, album),
        verb: code === "k" ? "Open" : exact ? "Open album" : "Search",
        title: code === "k" ? "Open slskd's search page" : `Open ${exact ? "the album" : `a search for "${albumQuery(album)}"`} in ${SERVER_NAMES[code]} to ${code === "c" ? "buy" : "download"} it`,
      });
    }
    if (lastfm.configured(s)) addBadge("f")("action", { href: lastfm.link(s, album), verb: "Open", title: `Open "${albumQuery(album)}" on Last.fm` });
    const showArtist = album.sideArtist && showArtistBadges(s, album.sideArtist, "library-badges-artist");
    startMarkers(s, "music", scan, (index, hrefs) => {
      showArtist?.(index, hrefs);
      const byMbid = lookupGroup(index, album.mbids.map((id) => `mb:${id}`));
      const byId = byMbid ? { group: null } : lookupStreaming(index, album);
      const group = addTitleMatch(byMbid || byId.group, lookupAlbum(index, album.artists, [album.title]));
      const how = byMbid ? "MusicBrainz ID" : byId.group ? byId.how : "artist and title";
      let possible = null;
      for (const [code, set] of setters) {
        const name = SERVER_NAMES[code];
        if (index.errors[code]) {
          set("error", { title: `${name}: ${index.errors[code]}` });
        } else if (group?.[code]) {
          set("owned", { href: hrefs[code](group[code]), how, title: `In ${name} (matched by ${how})` });
        } else if (code === "n" && (possible = possibleAlbum(index, album))) {
          set("maybe", { href: hrefs.n(possible.n), title: `Not sure: Navidrome may have this as "${possible._}". Click to open it and check.` });
        } else {
          const query = code === "n" ? album.title : albumQuery(album);
          const own = (code === "s" && album.spotifyIds?.[0]) || (code === "w" && album.tidalIds?.[0]) || (code === "a" && album.appleIds?.[0]) || (code === "z" && album.deezerIds?.[0]);
          const href = own ? hrefs[code](own) : SEARCH[code](s, query);
          set("missing", { href, verb: own ? "Open" : "", title: `Not found in ${name}. Click to ${own ? `open the album on ${name}` : `search ${name} for "${query}"`}.` });
        }
      }
    });
  }

  // Film pages match by TMDB ID through the index, falling back to title and year.
  // Artist badges are like an album's, for an artist with albums in (or on Spotify followed from) each library. Returns
  // what fills them in from the index.
  function showArtistBadges(s, page, hostId = "library-badges") {
    const libraries = configuredCodes(s, INDEX_SOURCES.music);
    const downloads = albumDownloaders(s);
    if (!libraries.length && !downloads.length) return null;

    // Searches use the localized name alone.
    const name = page.artists[0];
    const query = name.match(/\[([^\]]+)\]\s*$/)?.[1] || name;
    const addBadge = createBadgeRow(page.anchor, page.position, hostId);
    const host = document.getElementById(hostId);
    host.shadowRoot.querySelector(".row").classList.add("artist", ...(page.narrow ? ["narrow"] : []));
    // The row is shifted up rather than given a negative top margin, which would put it beside a floated name.
    const [top, bottom = 0, left = 0] = page.margins;
    host.style.position = "relative";
    host.style.top = `${top}px`;
    host.style.margin = `0 0 ${top + bottom}px ${left}px`;
    const setters = libraries.map((code) => [code, addBadge(code)]);
    for (const code of downloads) {
      addBadge(code)("action", {
        href: SERVERS[code].link(s, { ...page, artists: [query] }),
        verb: code === "k" ? "Open" : "Search",
        title: code === "k" ? "Open slskd's search page" : `Open a search for "${query}" in ${SERVER_NAMES[code]}`,
      });
    }
    if (lastfm.configured(s)) addBadge("f")("action", { href: lastfm.link(s, { artists: [query] }), verb: "Open", title: `Open ${query} on Last.fm` });
    return (index, hrefs) => {
      const found = lookupArtist(index, { name, spotifyId: page.spotifyIds[0], tidalId: page.tidalIds?.[0], appleId: page.appleIds?.[0], deezerId: page.deezerArtistIds?.[0], mbid: page.mbids[0] });
      for (const [code, set] of setters) {
        const server = SERVER_NAMES[code];
        const id = found?.artist[code];
        const count = id ? found.artist.c[code] || 0 : 0;
        const short = count ? String(count) : "";
        const note = id ? artistNote(found.artist.c, code) : "";
        if (index.errors[code]) {
          set("error", { title: `${server}: ${index.errors[code]}` });
        } else if (id && found.unsure) {
          set("maybe", { href: hrefs.artist[code](id), note, short, title: `Not sure: ${server} has an artist by this name, but your files are tagged with another artist's MusicBrainz ID. Click to open it and check.` });
        } else if (id) {
          set("owned", { href: hrefs.artist[code](id), note, short, how: found.how, title: `In ${server} (${note ? `${note}, ` : ""}matched by ${found.how})` });
        } else if (code === "s" && page.spotifyIds[0]) {
          set("missing", { href: hrefs.artist.s(page.spotifyIds[0]), verb: "Open", title: "Not found in Spotify. Click to open the artist on Spotify." });
        } else if (code === "w" && page.tidalIds?.[0]) {
          set("missing", { href: hrefs.artist.w(page.tidalIds[0]), verb: "Open", title: "Not found in Tidal. Click to open the artist on Tidal." });
        } else if (code === "a" && page.appleIds?.[0]) {
          set("missing", { href: hrefs.artist.a(page.appleIds[0]), verb: "Open", title: "Not found in Apple Music. Click to open the artist on Apple Music." });
        } else if (code === "z" && page.deezerArtistIds?.[0]) {
          set("missing", { href: hrefs.artist.z(page.deezerArtistIds[0]), verb: "Open", title: "Not found in Deezer. Click to open the artist on Deezer." });
        } else {
          set("missing", { href: ARTIST_SEARCH[code](s, query), title: `Not found in ${server}. Click to search ${server} for "${query}".` });
        }
      }
    };
  }

  function runArtistPage(s, page, scan) {
    const show = showArtistBadges(s, page);
    if (!show) return showSetup(page.anchor);
    startMarkers(s, "music", scan, show);
  }

  function findFilm(index, film) {
    const byId = lookupGroup(index, filmIdKeys(film));
    if (byId) return { group: byId, how: "TMDB ID" };
    const near = film.title && film.year ? lookupFilm(index, film.title, Number(film.year)) : null;
    return near?.exact ? { group: near.group, how: "title and year" } : { group: null, how: "" };
  }

  function runFilmPage(s, film, scan) {
    const tv = film.type === "tv";
    const libraries = configuredCodes(s, INDEX_SOURCES.films);
    const showRadarrPill = !tv && radarr.configured(s);
    const showSonarrPill = tv && sonarr.configured(s);
    if (!libraries.length && !showRadarrPill && !showSonarrPill) return showSetup(film.anchor);

    const addBadge = createBadgeRow(film.anchor);
    const setters = libraries.map((code) => [code, addBadge(code)]);
    const radarrSet = showRadarrPill ? addBadge("r") : null;
    if (radarrSet) showRadarr(s, film, radarrSet);
    if (showSonarrPill) showSonarr(s, film, addBadge("o"));
    let upgradeFrom = "";
    startMarkers(s, "films", scan, (index, hrefs) => {
      const { group, how } = findFilm(index, film);
      for (const [code, set] of setters) {
        const name = SERVER_NAMES[code];
        if (index.errors[code]) {
          set("error", { title: `${name}: ${index.errors[code]}` });
        } else if (group?.[code]) {
          showOwned(s, code, set, hrefs[code], group[code], how, film).then((details) => {
            // A film you only have in SD or 720p notes the upgrade on its Radarr pill.
            if (!radarrSet || upgradeFrom || !["720p", "SD"].includes(details?.resolution)) return;
            upgradeFrom = details.resolution;
            showRadarr(s, film, radarrSet, upgradeFrom);
          }, () => {});
        } else {
          set("missing", { href: SEARCH[code](s, film.title), title: `Not found in ${name}. Click to search ${name} for "${film.title}".` });
        }
      }
    });
  }

  const LANGUAGE_NAMES = new Intl.DisplayNames(["en"], { type: "language" });
  const ENGLISH = /^(?:en|eng)$/i;

  // Foreign-language films note their audio and whether English subtitles are there.
  function languageNote(details) {
    if (!details.audio || ENGLISH.test(details.audio) || /^(?:und|zxx|mul)$/i.test(details.audio)) return "";
    let language = details.audio;
    try {
      language = LANGUAGE_NAMES.of(details.audio);
    } catch {
      language = details.audio;
    }
    return `${language} audio · ${(details.subtitles || []).some((code) => ENGLISH.test(code)) ? "EN subs" : "no EN subs"}`;
  }

  function plural(count, one) {
    return `${count} ${one}${count === 1 ? "" : "s"}`;
  }

  // Owned films, shows and videos add their quality, size, languages, season and episode counts and watched state,
  // and Letterboxd pages note a watched film you haven't logged.
  async function showOwned(s, code, set, hrefFor, id, how, film = null) {
    const name = SERVER_NAMES[code];
    const title = `In ${name} (matched by ${how})`;
    const href = hrefFor(id);
    set("owned", { href, how, title });
    const details = s.displayDetails === "off" ? null : await SERVERS[code].details(s, id).catch(() => null);
    if (!details) return null;
    const parts = details.episodes !== undefined
      ? [plural(details.seasons || 0, "season"), plural(details.episodes || 0, "episode")]
      : [details.quality, formatSize(details.size), languageNote(details)];
    if (details.watched) parts.push("watched");
    if (details.watched && film?.slug && letterboxd.configured(s) && !(await letterboxd.logged(s, film.slug).catch(() => true))) parts.push("not logged on Letterboxd");
    const note = parts.filter(Boolean).join(" · ");
    set("owned", { href, how, title: `${title}${note ? `: ${note}` : ""}`, note });
    return details;
  }

  // YouTube videos match by the video ID in the library's file names.
  function runVideoPage(s, video, scan) {
    const libraries = configuredCodes(s, INDEX_SOURCES.videos);
    if (!libraries.length) return showSetup(video.anchor);

    const addBadge = createBadgeRow(video.anchor);
    const setters = libraries.map((code) => [code, addBadge(code)]);
    startMarkers(s, "videos", scan, (index, hrefs) => {
      const group = lookupGroup(index, [`youtube:${video.video}`]);
      for (const [code, set] of setters) {
        const name = SERVER_NAMES[code];
        if (index.errors[code]) {
          set("error", { title: `${name}: ${index.errors[code]}` });
        } else if (group?.[code]) {
          showOwned(s, code, set, hrefs[code], group[code], "video ID");
        } else {
          set("missing", { href: SEARCH[code](s, video.title), title: `Not found in ${name}. Click to search ${name} for "${video.title}".` });
        }
      }
    });
  }

  function radarrAddLink(s, film) {
    if (film.tmdb) return radarr.link(s, film, null);
    const term = film.imdb ? `imdb:${film.imdb}` : `${film.title} ${film.year || ""}`.trim();
    return `${s.radarrUrl}/add/new?term=${encodeURIComponent(term)}`;
  }

  function showRadarr(s, film, set, upgradeFrom = "") {
    const upgrade = upgradeFrom ? `upgrade from ${upgradeFrom}` : "";
    if (!film.tmdb) return set("action", { href: radarrAddLink(s, film), note: upgrade, title: "Open Radarr's add page" });
    set("action", { href: radarr.link(s, film, null), note: upgrade, title: "Open Radarr's add page" });
    const run = (set.run = {});
    radarr.movie(s, film).then(({ movie, state }) => {
      if (set.run !== run) return;
      const note = [upgrade, state].filter(Boolean).join(" · ");
      if (note) set("action", { href: radarr.link(s, film, movie), note, title: `Radarr: ${note}. Open it to search or add the movie.` });
    }, (error) => set("error", { href: radarr.link(s, film, null), title: `Radarr: ${error.message}` }));
  }

  // Films and shows always link to Radarr or Sonarr, even when a library has them, to manage, search or upgrade them.
  function showSonarr(s, show, set) {
    set("action", { href: sonarr.link(s, show, null), title: "Open Sonarr's add page" });
    sonarr.series(s, show).then(({ series, state }) => {
      if (state) set("action", { href: sonarr.link(s, show, series), note: state, title: `Sonarr: ${state}. Open it to search or add the show.` });
    }, (error) => set("error", { href: sonarr.link(s, show, null), title: `Sonarr: ${error.message}` }));
  }

  // ---------------------------------------------------------------------------
  // Sites
  // ---------------------------------------------------------------------------
  function albumPage(anchor, title, artists, media = null, mbids = []) {
    if (!anchor || !title || !artists.length) return null;
    return {
      anchor,
      title,
      artists,
      mbids,
      spotifyIds: mediaIds(media, "spotify"),
      deezerIds: mediaIds(media, "deezer"),
      tidalIds: mediaIds(media, "tidal"),
      appleIds: appleMediaIds(media),
    };
  }

  function parseRym() {
    const media = document.getElementById("media_link_button_container_top");
    const titleEl = document.querySelector(".album_title");
    if (!titleEl) return null;
    const title = media?.dataset.albums || titleEl.firstChild?.textContent?.trim() || "";
    const artists = media?.dataset.artists
      ? [media.dataset.artists]
      : [...document.querySelectorAll(".album_info a.artist")].map((a) => a.textContent.trim());
    return albumPage(titleEl, title, artists.filter(Boolean), media);
  }

  // The badges go under the play button row, since the album header has a fixed height.
  function parseSpotify() {
    const id = currentPath().match(/^\/album\/([A-Za-z0-9]+)/)?.[1];
    const titleEl = document.querySelector('[data-testid="album-page"] :is([data-testid="entityTitle"], [data-testid="adaptiveEntityTitle"])');
    const anchor = document.querySelector('[data-testid="album-page"] [data-testid="action-bar-row"]');
    const artists = [...document.querySelectorAll('[data-testid="entity-header"] [data-testid="creator-link"]')].map((a) => a.textContent.trim()).filter(Boolean);
    const page = id && titleEl && anchor ? albumPage(anchor, titleEl.textContent.trim(), artists) : null;
    return page && { ...page, spotifyIds: [id] };
  }

  function parseDeemix() {
    const id = currentPath().match(/^\/album\/(\d+)/)?.[1];
    const titleEl = document.querySelector(".image-header h1");
    const artist = document.querySelector(".image-header h2 p")?.textContent.split("•")[0].trim();
    const page = id && titleEl ? albumPage(titleEl, ownText(titleEl), artist ? [artist] : []) : null;
    return page && { ...page, deezerIds: [id] };
  }

  function parseDeezer() {
    const id = currentPath().match(/^\/(?:[a-z]{2}\/)?album\/(\d+)/)?.[1];
    const header = id && document.querySelector('[data-testid="masthead"]:has([data-testid="album-cover"])');
    const title = header?.querySelector("h2");
    const artists = [...(header?.querySelectorAll('[data-testid="creator-name"]') || [])].map((a) => a.textContent.trim()).filter(Boolean);
    const page = title ? albumPage(title.parentElement.lastElementChild, title.textContent.trim(), artists) : null;
    return page && { ...page, deezerIds: [id] };
  }

  function parseDeezerArtist() {
    const name = /^\/(?:[a-z]{2}\/)?artist\/\d+/.test(currentPath()) && document.querySelector('[data-testid="masthead"]:has(> * > [data-testid="artist-cover"]) h2');
    return name ? artistPage(name, name.textContent.trim(), { deezerId: currentPath().match(/^\/(?:[a-z]{2}\/)?artist\/(\d+)/)?.[1] }) : null;
  }

  function parseTidarr() {
    const id = currentPath().match(/^\/album\/(\d+)/)?.[1];
    const titleEl = document.querySelector("h1.MuiTypography-root");
    const header = titleEl?.closest(".MuiCardContent-root");
    const artists = [...(header?.querySelectorAll(".MuiTypography-subtitle2 button") || [])].map((button) => button.textContent.trim()).filter(Boolean);
    const page = id && titleEl ? albumPage(titleEl.closest("a") || titleEl, titleEl.textContent.trim(), artists) : null;
    return page && { ...page, tidalIds: [id] };
  }

  function parseTidal() {
    const id = currentPath().match(/^\/album\/(?:[^/]+\/)?(\d+)/)?.[1];
    const header = id && document.querySelector('[data-test="main"] [data-test="meta-release-date"]')?.closest('[class*="_detailContainer"]');
    const title = header?.querySelector('[data-test="title"]');
    const line = header?.querySelector('[data-test="meta-release-date"]').parentElement.parentElement;
    const page = title ? albumPage(line, title.textContent.trim(), tidalCredits(header)) : null;
    return page && { ...page, tidalIds: [id] };
  }

  function parseLetterboxd() {
    const tmdb = document.body.dataset.tmdbId;
    const anchor = document.querySelector(".details h1.primaryname, .details h1");
    if (!tmdb || !anchor) return null;
    return {
      anchor,
      tmdb,
      type: document.body.dataset.tmdbType === "tv" ? "tv" : "movie",
      title: anchor.textContent.trim(),
      year: document.querySelector(".details .releasedate a")?.textContent.trim() || "",
      slug: currentPath().match(/^\/film\/([^/]+)/)?.[1] || "",
    };
  }

  // A track page without a "from" album link is a single released on its own.
  function parseBandcamp() {
    const single = currentPath().startsWith("/track/") && !document.querySelector('#name-section a[href*="/album/"]');
    if (!currentPath().startsWith("/album/") && !single) return null;
    const anchor = document.querySelector("#name-section h2.trackTitle, #name-section h2");
    const og = document.querySelector('meta[property="og:title"]')?.content || "";
    const split = og.lastIndexOf(", by ");
    if (!anchor || split < 0) return null;
    const page = albumPage(anchor, og.slice(0, split).trim(), [og.slice(split + 5).trim()]);
    return page && { ...page, sideArtist: parseBandcampArtist() };
  }

  // Discogs' header is a grid beside the cover, so the badges go at the top of the info block under the title.
  function parseDiscogs() {
    if (!/^\/(?:[a-z]{2}\/)?(release|master)\/\d+/.test(currentPath())) return null;
    const heading = document.querySelector("h1");
    if (!heading) return null;
    const artists = [...heading.querySelectorAll('a[href*="/artist/"]')].map((a) => discogsName(a.textContent));
    const text = heading.textContent;
    const split = text.lastIndexOf(" – ");
    const page = albumPage(heading, (split >= 0 ? text.slice(split + 3) : text).trim(), artists);
    const info = heading.parentElement?.querySelector(':scope > [class^="info_"]');
    return page && info ? { ...page, anchor: info, position: "afterbegin" } : page;
  }

  function parseAoty() {
    if (!/^\/album\//.test(currentPath())) return null;
    const headline = document.querySelector(".albumHeadline");
    const anchor = headline?.querySelector(".albumTitle") || document.querySelector(".albumTitle") || document.querySelector("h1");
    const artist = headline?.querySelector(".artist")?.textContent.trim() || document.querySelector("h1.artist")?.textContent.trim();
    const title = anchor?.textContent.trim();
    if (artist && title) return albumPage(anchor, title, artistVariants({ artist }));
    const og = (document.querySelector('meta[property="og:title"]')?.content || "").split(" - ");
    return og.length >= 2 ? albumPage(anchor, og[1].trim(), artistVariants({ artist: og[0].trim() })) : null;
  }

  // MusicBrainz release and release group pages match by MBID first, as tagged by Picard or beets.
  function parseMusicBrainz() {
    const match = currentPath().match(/^\/(release|release-group)\/([0-9a-f-]{36})/);
    const header = document.querySelector(".releaseheader, .rgheader");
    const anchor = header?.querySelector("h1");
    if (!match || !anchor) return null;
    const artists = [...header.querySelectorAll('.subheader a[href*="/artist/"]')].map((a) => a.textContent.trim());
    const group = header.querySelector('.subheader a[href*="/release-group/"]')?.getAttribute("href").match(/([0-9a-f-]{36})/)?.[1];
    return albumPage(anchor, anchor.textContent.trim(), artists, null, [match[2], group].filter(Boolean));
  }

  // The Fork and The Drop have no album pages; a review opens in a dialog, which gets the badges.
  function parseFork() {
    const modal = document.querySelector(".modal-overlay.open .modal-content");
    const anchor = modal?.querySelector(".modal-title");
    const artist = modal?.querySelector(".modal-artist")?.textContent.trim();
    return anchor && artist ? albumPage(anchor, anchor.textContent.trim(), artistVariants({ artist })) : null;
  }

  function parseYoutube() {
    const video = currentPath() === "/watch" ? new URLSearchParams(location.search).get("v") : null;
    const flexy = document.querySelector("ytd-watch-flexy");
    const anchor = document.querySelector("ytd-watch-metadata #title");
    const title = anchor?.querySelector("h1")?.textContent.trim();
    if (!video || !anchor || !title || (flexy?.hasAttribute("video-id") && flexy.getAttribute("video-id") !== video)) return null;
    return { anchor, video, title };
  }

  // Margins (top, bottom, left) take back the space a page already leaves around the spot, so the badges sit close under
  // the name and line up with it. A narrow column leaves out the badges' notes.
  function artistPage(anchor, name, { spotifyId, appleId, deezerId, mbid, position, margins = [0], narrow = false } = {}) {
    if (!anchor || !name) return null;
    return { artist: true, anchor, position, margins, narrow, title: "", artists: [name], spotifyIds: [spotifyId].filter(Boolean), mbids: [mbid].filter(Boolean), deezerIds: [], deezerArtistIds: [deezerId].filter(Boolean), tidalIds: [], appleIds: [appleId].filter(Boolean) };
  }

  // The name floats, so the badges go at the end of its box, below the float.
  function parseRymArtist() {
    const heading = currentPath().startsWith("/artist/") && document.querySelector("h1.artist_name_hdr");
    if (!heading) return null;
    const box = heading.closest(".artist_name");
    return artistPage(box || heading, ownText(heading) || heading.textContent.trim(), box ? { position: "beforeend", margins: [-6, 0] } : {});
  }

  function parseSpotifyArtist() {
    const spotifyId = currentPath().match(/^\/artist\/([A-Za-z0-9]+)/)?.[1];
    const page = spotifyId && document.querySelector('[data-testid="artist-page"]');
    const title = page?.querySelector(SPOTIFY_ENTITY_TITLE);
    if (!title) return null;
    const name = title.textContent.trim();
    // The header stacks the name and the lines under it upwards from its bottom edge, so the badges can go between them.
    let line = title;
    for (let depth = 0; depth < 4 && line; depth++, line = line.parentElement) {
      const style = line.parentElement && getComputedStyle(line.parentElement);
      if (style?.display === "flex" && style.flexDirection === "column") return artistPage(line, name, { spotifyId });
    }
    return artistPage(page.querySelector('[data-testid="action-bar-row"]'), name, { spotifyId });
  }

  function parseTidalArtist() {
    const name = /^\/artist\/(?:[^/]+\/)?\d+/.test(currentPath()) && document.querySelector('[data-test="artist-profile-header"] [data-test="artist-name"]');
    return name ? artistPage(name.parentElement, name.textContent.trim()) : null;
  }

  function parseDeemixArtist() {
    const heading = /^\/artist\/\d+/.test(currentPath()) && document.querySelector(".image-header h1");
    return heading ? artistPage(heading.closest("header") || heading, heading.textContent.trim(), { margins: [-10, -26, 24], deezerId: currentPath().match(/^\/artist\/(\d+)/)?.[1] }) : null;
  }

  function parseTidarrArtist() {
    const heading = /^\/artist\/\d+/.test(currentPath()) && document.querySelector("h1.MuiTypography-root");
    return heading ? artistPage(heading.closest("a") || heading, heading.textContent.trim(), { margins: [-8, -8] }) : null;
  }

  // The artist is in the sidebar, on their music page and beside each of their albums and tracks. A label's sidebar isn't
  // an artist: its music page lists other artists' albums, and its albums are by someone else. The sidebar is narrow, so the
  // badges go under its Follow button.
  function parseBandcampArtist() {
    const name = ownText(document.querySelector("#band-name-location .title"));
    const items = document.querySelectorAll(".music-grid-item").length;
    const og = document.querySelector('meta[property="og:title"]')?.content || "";
    const own = items
      ? document.querySelectorAll(".music-grid-item .artist-override").length <= items / 2
      : og.includes(", by ") && symbolKey(og.slice(og.lastIndexOf(", by ") + 5)) === symbolKey(name);
    if (!own) return null;
    return artistPage(document.querySelector("#bio-container .following-actions-wrapper") || document.getElementById("band-name-location"), name, { margins: [-8], narrow: true });
  }

  function parseDiscogsArtist() {
    const heading = discogsArtistId(currentPath()) && document.querySelector("h1");
    if (!heading) return null;
    const info = heading.parentElement.querySelector(':scope > [class^="info_"]');
    return artistPage(info || heading, discogsName(heading.textContent), info ? { position: "afterbegin", margins: [-4, -6] } : {});
  }

  function parseAotyArtist() {
    const heading = currentPath().startsWith("/artist/") && (document.querySelector(".artistHeadline") || document.querySelector("h1"));
    return heading ? artistPage(heading, heading.textContent.trim(), { margins: [-parseFloat(getComputedStyle(heading).marginBottom) || 0] }) : null;
  }

  // Last.fm's addresses name the artist and album (/music/Artist/Album); pages under them (+albums, +similar) start with "+".
  function lastfmName(part) {
    try {
      return decodeURIComponent(part.replace(/\+/g, " ")).trim();
    } catch {
      return part;
    }
  }

  function lastfmParts(pathname) {
    const parts = pathname.replace(/^\/[a-z]{2}(?=\/music\/)/, "").split("/").slice(1);
    return parts[0] === "music" && parts[1] && !parts[1].startsWith("+") ? parts.slice(1) : null;
  }

  // The badges go at the end of the header's title block, under the artist's name on album pages.
  function parseLastfm() {
    const [artist, album, ...rest] = lastfmParts(currentPath()) || [];
    if (!album || album.startsWith("+") || album === "_" || rest.length) return null;
    const heading = document.querySelector(".header-new-title");
    const title = heading?.textContent.trim() || lastfmName(album);
    const page = albumPage(lastfmHeader(heading), title, [document.querySelector(".artist-for-album, .header-new-crumb")?.textContent.trim() || lastfmName(artist)]);
    return page && { ...page, position: "beforeend" };
  }

  function parseLastfmArtist() {
    const [artist, more] = lastfmParts(currentPath()) || [];
    if (!artist || (more && !more.startsWith("+"))) return null;
    const heading = document.querySelector(".header-new-title");
    return artistPage(lastfmHeader(heading), heading?.textContent.trim() || lastfmName(artist), { position: "beforeend" });
  }

  // bleh wraps the title in its own block (.main-info); Last.fm's own header keeps it in .header-new-info.
  function lastfmHeader(heading) {
    return heading?.closest(".main-info, .header-new-info") || heading?.parentElement || null;
  }

  // Album links (/music/Artist/Album) and artist links (/music/Artist, or /music/+noredirect/Artist in track lists).
  // Track lists' small cover column is left to the album column beside it, and profiles, shouts and wikis are left alone.
  const LASTFM_SKIP = "header, nav, .masthead, .header-new, .shout, .wiki-content, .wiki-truncate-3-lines, .user-list-item, td.chartlist-image";
  const lastfmAlbums = linkScanner('a[href^="/music/"]', "music",
    (url) => {
      const [artist, album, ...rest] = lastfmParts(url.pathname) || [];
      return album && !album.startsWith("+") && album !== "_" && !rest.length ? `${artist}/${album}` : null;
    },
    (index, link, key) => {
      const [artist, title] = key.split("/").map(lastfmName);
      const item = { artists: [artist], title };
      // bleh's "recent 30 days" carousel turns its covers as you scroll, so its title takes the icons, centered with it.
      if (link.matches(".campfire-title")) return { group: lookupAlbum(index, item.artists, [title]), how: "artist and title", label: `${artist} – ${title}`, item, slot: inlineSlot(link) };
      // Cards keep their cover image beside the title, not in its link (an empty link covers the whole card), and bleh
      // builds some cards its own way, so the album's icons go on the card's first cover big enough to hold them.
      const card = link.closest(".js-link-block, .link-block, li");
      const image = [...(card?.querySelectorAll("img") || [])].find((img) => img.getBoundingClientRect().width >= 100);
      const cover = image && (image.closest(".cover-art, .media-item") || image.parentElement);
      return { group: lookupAlbum(index, item.artists, [title]), how: "artist and title", label: `${artist} – ${title}`, item, cover: cover || undefined };
    }, `${LASTFM_SKIP}, .link-block-cover-link`);

  function scanLastfm(index, hrefs) {
    lastfmAlbums(index, hrefs);
    const [pageArtist] = lastfmParts(currentPath()) || [];
    const artists = [];
    for (const link of document.querySelectorAll('a[href^="/music/"]')) {
      const url = linkUrl(link);
      const parts = url?.hostname === location.hostname ? url.pathname.split("/").slice(2) : [];
      const artist = parts[0] === "+noredirect" ? parts[1] : parts.length === 1 && !parts[0].startsWith("+") ? parts[0] : null;
      // An album tile's artist line is too narrow beside its play count, so only the album is marked there.
      if (!artist || artist === pageArtist || coverOf(link) || !link.textContent.trim() || link.closest(`${LASTFM_SKIP}, .grid-items-item-aux-text, .lbm`)) continue;
      artists.push({ item: link, key: `lastfm:${artist.toLowerCase()}`, name: link.textContent.trim() || lastfmName(artist), link });
    }
    markArtists(index, hrefs, artists);
  }

  function parseMusicBrainzArtist() {
    const mbid = currentPath().match(/^\/artist\/([0-9a-f-]{36})/)?.[1];
    const heading = mbid && document.querySelector(".artistheader h1");
    return heading ? artistPage(document.querySelector(".artistheader .subheader") || heading, (heading.querySelector("a") || heading).textContent.trim(), { mbid }) : null;
  }

  // Sites where the page changes without a reload are watched and re-checked when the URL changes, or when the
  // page rebuilds the header the badges sit under.
  const SITES = [
    { host: /(^|\.)rateyourmusic\.com$/, kind: "music", parse: () => parseRym() || parseRymArtist(), scan: scanRym },
    { host: /(^|\.)letterboxd\.com$/, kind: "films", parse: parseLetterboxd, scan: scanLetterboxd },

    { host: /(^|\.)bandcamp\.com$/, kind: "music", parse: () => parseBandcamp() || parseBandcampArtist(), scan: scanBandcamp },
    { host: /(^|\.)discogs\.com$/, kind: "music", parse: () => parseDiscogs() || parseDiscogsArtist(), scan: scanDiscogs, spa: true },
    { host: /(^|\.)albumoftheyear\.org$/, kind: "music", parse: () => parseAoty() || parseAotyArtist(), scan: scanAoty },
    { host: /(^|\.)musicbrainz\.org$/, kind: "music", parse: () => parseMusicBrainz() || parseMusicBrainzArtist(), scan: scanMusicBrainz },
    { host: /^the-(?:fork|drop-reviews)\.vercel\.app$/, kind: "music", parse: parseFork, scan: scanFork, spa: true },
    { host: /^www\.youtube\.com$/, kind: "videos", parse: parseYoutube, scan: scanYoutube, spa: true },
    { host: /^(?:open|xpui\.app)\.spotify\.com$/, kind: "music", parse: () => parseSpotify() || parseSpotifyArtist(), scan: scanSpotify, spa: true },
    { host: /^(?:(?:desktop|listen)\.)?tidal\.com$/, kind: "music", parse: () => parseTidal() || parseTidalArtist(), scan: scanTidal, spa: true },
    { host: /^www\.deezer\.com$/, kind: "music", parse: () => parseDeezer() || parseDeezerArtist(), scan: scanDeezer, spa: true },
    { host: /^www\.last\.fm$/, kind: "music", parse: () => parseLastfm() || parseLastfmArtist(), scan: scanLastfm, spa: true },
    { origin: (s) => s.deemixUrl, kind: "music", parse: () => parseDeemix() || parseDeemixArtist(), scan: scanDeemix, spa: true },
    { origin: (s) => s.tidarrUrl, kind: "music", parse: () => parseTidarr() || parseTidarrArtist(), scan: scanTidarr, spa: true },
    { origin: (s) => s.spicetifyLibraryUrl, kind: "music", parse: () => null, scan: scanSpicetifyLibrary, spa: true },
    { origin: (s) => s.tidalLibraryUrl, kind: "music", parse: () => null, scan: scanSpicetifyLibrary, spa: true },
    { origin: (s) => s.appleLibraryUrl, kind: "music", parse: () => null, scan: scanSpicetifyLibrary, spa: true },
    { origin: (s) => s.deezerLibraryUrl, kind: "music", parse: () => null, scan: scanSpicetifyLibrary, spa: true },
  ];
  const PAGE_RUNNERS = { music: runAlbumPage, films: runFilmPage, videos: runVideoPage };

  let scanStarted = false;

  function runSite(s, site) {
    const page = site.parse();
    if (page) {
      (page.artist ? runArtistPage : PAGE_RUNNERS[site.kind])(s, page, site.scan);
      if (site.scan) scanStarted = true;
    } else if (site.scan && !scanStarted) {
      scanStarted = true;
      startMarkers(s, site.kind, site.scan);
    }
    return page;
  }

  // What a page's badges are for, to tell when the page now shows something else.
  function pageKey(page) {
    return page ? JSON.stringify([page.title, page.artists, page.video, page.tmdb, page.slug]) : "";
  }

  // A site that switches pages without a reload can show the previous item for a moment after its address changes,
  // or update the item in place, so the badges are redone whenever what the page shows no longer matches them.
  function watchSpa(s, site) {
    let url = currentHref();
    let shown = pageKey(runSite(s, site));
    let timer = null;
    const schedule = () => {
      if (timer || document.hidden) return;
      timer = setTimeout(() => {
        timer = null;
        if (currentHref() !== url) {
          url = currentHref();
          shown = "";
        } else if (shown && (!document.getElementById("library-badges") || pageKey(site.parse()) !== shown)) {
          shown = "";
        }
        if (!shown) {
          document.getElementById("library-badges")?.remove();
          shown = pageKey(runSite(s, site));
        }
      }, 300);
    };
    new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
    document.addEventListener("visibilitychange", schedule);
  }

  function notify(message) {
    if (HOST) HOST.notify(message);
    else if (IN_SPOTIFY) Spicetify.showNotification(message);
    else alert(message);
  }

  // Copies every setting (including passwords and tokens) to the clipboard, or reads them back, to set up another browser.
  // Spotify's and TIDAL's apps have no prompt dialog, so there import reads the clipboard directly.
  async function exportSettings() {
    const text = JSON.stringify(getSettings());
    try {
      await (HOST ? HOST.copy(text) : IN_SPOTIFY && Spicetify.Platform?.ClipboardAPI ? Spicetify.Platform.ClipboardAPI.copy(text) : navigator.clipboard.writeText(text));
      notify("Library Badges settings copied to the clipboard. They include your passwords and tokens.");
    } catch {
      if (IN_SPOTIFY || HOST) notify("Couldn't copy the Library Badges settings to the clipboard.");
      else prompt("Copy your Library Badges settings (they include your passwords and tokens):", text);
    }
  }

  // Spotify's app refuses the browser's clipboard read, so there it goes through Spotify's own clipboard API. Settings
  // with no server addresses (an export of a fresh install) are refused rather than wiping the setup.
  async function importSettings() {
    const paste = () => (HOST ? HOST.paste() : Spicetify.Platform?.ClipboardAPI ? Spicetify.Platform.ClipboardAPI.paste() : navigator.clipboard.readText());
    const text = IN_SPOTIFY || HOST ? await Promise.resolve().then(paste).catch(() => "") : prompt("Paste exported Library Badges settings:");
    if (!text) return (IN_SPOTIFY || HOST) && notify("Copy exported Library Badges settings first, then choose Import settings.");
    try {
      const raw = JSON.parse(text);
      if (!raw || typeof raw !== "object" || !SETTING_KEYS.some((key) => key in raw)) throw new Error("Not settings");
      const values = normalizeSettings(raw);
      if (!URL_KEYS.some((key) => values[key])) return notify("Those settings have no server addresses. Export them from the browser where Library Badges is set up, then import again.");
      await Promise.all(SETTING_KEYS.map((key) => gm.set(key, values[key])));
      location.reload();
    } catch {
      notify(IN_SPOTIFY || HOST ? "The clipboard doesn't hold Library Badges settings. Export them first, then choose Import settings." : "Those aren't Library Badges settings.");
    }
  }

  gm.ready().then(() => {
    gm.menu("Settings", openSettings);
    gm.menu("Refresh library index", clearIndexes);
    gm.menu("Export settings", exportSettings);
    gm.menu("Import settings", importSettings);
    if (document.getElementById("library-badges")) return;
    const settings = getSettings();
    const site = SITES.find((entry) => (entry.host ? entry.host.test(location.hostname) : isCurrentOrigin(entry.origin(settings))));
    if (site?.spa) watchSpa(settings, site);
    else if (site) runSite(settings, site);
  });
})();
