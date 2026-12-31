// Sprung aus dem Katalog zu einem Gerät des offenen Projekts. Der Weg `/app` öffnet „Info“ mit „Applikation“, dort steht „Aktualisieren“.
export function createCatalogJump({ P, clearFocus, go }) {
  return (prj, dev) => {
    const d = P.active === prj ? P.data.get(prj) : null;
    if (!d?.project?.devices.some((x) => x.id === dev)) return false;
    // Das Gerät öffnet sich oben. Bliebe die untere Hälfte aktiv, zeigte „Eigenschaften“ weiter deren Gerät.
    if (d.focus === 'lower') d.focus = 'upper';
    // Ein dort noch gewähltes Kommunikationsobjekt stünde sonst statt „Applikation“ in „Info“.
    clearFocus(prj, dev);
    go(`#/prj/${prj}/dev/${dev}/app`);
    return true;
  };
}
