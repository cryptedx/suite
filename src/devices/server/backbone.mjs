export function createBackbone({ projects = null, keyring = null } = {}) {
  const fromProject = () => { try { return projects?.backbone?.() ?? null; } catch { return null; } };
  return {
    /** Mit Ziel: ob dort gesichert wird. Meldet die Suche das Routing als ungesichert, gilt nur ein geladener Schlüssel des Projekts. */
    key(target = null) {
      const p = fromProject();
      if (p?.mode === 'off') return null;
      const open = target !== null && target.secured !== true;
      if (p?.key) return !open || p.loaded === true ? p.key : null;
      if (open) return null;
      try { return keyring?.backboneKey?.() ?? null; } catch { return null; }
    },
    open: () => fromProject()?.mode === 'off',
  };
}
