// Feste Tunnelauswahl (Nightly)
export default {
  'Ungültige Angabe „tunnel“.': 'Invalid value for "tunnel".',
  'Tunnel: Fest gewählt nimmt die App nur diesen und meldet es, wenn er belegt ist. Das geht nur mit KNX IP Secure und gilt ab der nächsten Verbindung.': 'Tunnel: if you pick one, the app uses only that tunnel and tells you when it is in use. This works only with KNX IP Secure and applies from the next connection.',
  'Diese Schnittstelle ist nicht gesichert (KNX IP Secure). Dort vergibt sie den Tunnel selbst, er lässt sich nicht fest wählen.': 'This interface is not secured (KNX IP Secure). It assigns the tunnel itself, so you cannot pick one.',
  'Ein fest gewählter Tunnel geht nur über TCP – Protokoll auf TCP oder Automatisch stellen.': 'A fixed tunnel works only over TCP – set the protocol to TCP or Automatic.',
  'Für diese Schnittstelle ist ein Zugang bekannt, sie nimmt aber keine gesicherte Verbindung an. Ungesichert verbindet sich die App nicht von selbst. Wurde die Schnittstelle zurückgesetzt: Einstellungen, Verbindungen, Eigene Tunnel, Protokoll UDP wählen.': 'A login for this interface is known, but it does not accept a secure connection. The app does not connect unsecured on its own. If the interface was reset: Settings, Connections, Custom Tunnels, choose the UDP protocol.',
  'nimmt keine gesicherte Verbindung an': 'does not accept a secure connection',
  'Die Schnittstelle wurde nicht geprüft: Ihr Authentifizierungscode ist nicht bekannt.': 'The interface was not verified: its authentication code is not known.',
  'Ohne Authentifizierungscode kann die App nicht prüfen, ob wirklich diese Schnittstelle antwortet. Eine fremde könnte das Passwort erraten. Den Code eintragen oder ohne Prüfung verbinden.': 'Without the authentication code the app cannot verify that this interface is really the one answering. Another one could guess the password. Enter the code, or connect without verification.',
  'reserviert': 'reserved',
  'Für diese Verbindung ist der Tunnel von Benutzer {user} fest gewählt. Ändern: Einstellungen, Verbindungen, Eigene Tunnel.': 'This connection is set to the tunnel of user {user}. To change it: Settings, Connections, Custom Tunnels.',
  'Für diese Verbindung ist der Tunnel von Benutzer {user} fest gewählt. Er ist belegt, oder die Schnittstelle gibt ihn nicht heraus ({detail}). Einen anderen nimmt die App nicht.': 'This connection is set to the tunnel of user {user}. It is in use, or the interface does not provide it ({detail}). The app does not use another one.',
  'Für diese Verbindung ist der Tunnel von Benutzer {user} fest gewählt. Dafür ist kein Zugang bekannt, oder der Tunnel ist reserviert. Einen anderen nimmt die App nicht.': 'This connection is set to the tunnel of user {user}. No access is known for it, or the tunnel is reserved. The app does not use another one.',
};
