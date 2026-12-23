(function() {
  "use strict";

  function pair(lines, ja) {
    return lines.map(c => {
      const matches = ja.filter(j => Math.min(c.end, j.end) - Math.max(c.start, j.start) > 0.15);
      return { ...c, ja: [...new Set(matches.map(j => j.text))].join(" ") };
    });
  }

  async function retryTrack(load, current, wait = ms => new Promise(resolve => setTimeout(resolve, ms))) {
    for (let i = 0; i < 3; i++) {
      if (current() === false) {
        throw Error("動画が変わりました");
      }
      try {
        const result = await load(i);
        if (current() === false) {
          throw Error("動画が変わりました");
        }
        return result;
      } catch (error) {
        if (i === 2) {
          throw error;
        }
        const delays = [0, 800, 2000];
        if (!current()) throw error;
        await wait(delays[i + 1]);
      }
    }
    throw new Error("All retries failed");
  }

  function createLoader(fetchSubtitles, isConnected) {
    let loading = false;
    let revision = 0;

    async function load() {
      ++revision;
      if (loading) return;
      loading = true;
      try {
        while (isConnected()) {
          const id = revision;
          await fetchSubtitles(id);
          if (revision === id) break;
        }
      } finally {
        loading = false;
      }
    }

    return Object.freeze({
      load,
      get loading() { return loading; },
      get revision() { return revision; }
    });
  }

  const RLStudySubtitles = Object.freeze({
    pair,
    retryTrack,
    createLoader
  });

  globalThis.RLStudySubtitles = RLStudySubtitles;
})();