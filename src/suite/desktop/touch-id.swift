// Touch ID statt Projektpasswort. Den Schlüssel erzeugt der Sicherheitschip und gibt ihn nie heraus; benutzen lässt er sich nur
// mit einem der jetzt hinterlegten Finger. Kommt ein Finger dazu oder geht einer weg, ist er ungültig.
// Aufruf: touch-id available | seal | open | confirm, Eingaben als JSON über stdin, Ergebnis auf stdout. Nichts davon steht in der Prozessliste.
import CryptoKit
import Foundation
import LocalAuthentication

// Dieselben Zahlen stehen in touch-id.mjs.
enum Ende: Int32, Error { case abgebrochen = 10, nichtNutzbar = 11, ungueltig = 12 }

struct Eintrag: Codable { let key, enc, box: Data }
struct Verschliessen: Decodable { let project, password: String }
struct Bestaetigen: Decodable {
  let reason, cancel: String
  let silent: Bool? // wie bei Oeffnen
}
struct Oeffnen: Decodable {
  let project, reason, cancel: String
  let entry: Eintrag
  let silent: Bool? // nur für die Tests: kein Fenster zeigen, ohne Finger darf dann nichts aufgehen
}

let verfahren = HPKE.Ciphersuite.P256_SHA256_AES_GCM_256

func nutzbar() throws {
  guard SecureEnclave.isAvailable, LAContext().canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil) else { throw Ende.nichtNutzbar }
}

func eingabe<T: Decodable>(_ art: T.Type) throws -> T {
  do { return try JSONDecoder().decode(art, from: FileHandle.standardInput.readDataToEndOfFile()) } catch { throw Ende.ungueltig }
}

func verschliessen(_ e: Verschliessen) throws -> Data {
  guard let regel = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, [.privateKeyUsage, .biometryCurrentSet], nil) else { throw Ende.nichtNutzbar }
  let schluessel = try SecureEnclave.P256.KeyAgreement.PrivateKey(accessControl: regel)
  var sender = try HPKE.Sender(recipientKey: schluessel.publicKey, ciphersuite: verfahren, info: Data(e.project.utf8))
  let box = try sender.seal(Data(e.password.utf8))
  return try JSONEncoder().encode(Eintrag(key: schluessel.dataRepresentation, enc: sender.encapsulatedKey, box: box))
}

func fenster(_ grund: String, abbrechen: String, still: Bool?) -> LAContext {
  let kontext = LAContext()
  kontext.localizedReason = grund
  kontext.localizedCancelTitle = abbrechen
  kontext.localizedFallbackTitle = "" // kein zweiter Knopf für das Mac-Passwort, das hier nichts öffnet
  kontext.interactionNotAllowed = still == true
  return kontext
}

func ende(_ f: LAError) -> Ende {
  switch f.code {
  case .biometryNotAvailable, .biometryNotEnrolled, .biometryLockout, .biometryNotPaired, .biometryDisconnected, .passcodeNotSet, .notInteractive: return .nichtNutzbar
  default: return .abgebrochen
  }
}

// Nur ein Finger zählt, nie das Mac-Passwort oder die Uhr. Ohne ausdrückliches Ja endet das hier mit einem Fehler.
func bestaetigen(_ e: Bestaetigen) throws {
  let kontext = fenster(e.reason, abbrechen: e.cancel, still: e.silent)
  let fertig = DispatchSemaphore(value: 0)
  var ja = false
  var fehler: Error?
  kontext.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, localizedReason: e.reason) { ja = $0; fehler = $1; fertig.signal() }
  fertig.wait()
  guard ja else { throw (fehler as? LAError).map(ende) ?? Ende.abgebrochen }
}

func oeffnen(_ e: Oeffnen) throws -> Data {
  let kontext = fenster(e.reason, abbrechen: e.cancel, still: e.silent)
  do {
    let schluessel = try SecureEnclave.P256.KeyAgreement.PrivateKey(dataRepresentation: e.entry.key, authenticationContext: kontext)
    var empfaenger = try HPKE.Recipient(privateKey: schluessel, ciphersuite: verfahren, info: Data(e.project.utf8), encapsulatedKey: e.entry.enc)
    return try empfaenger.open(e.entry.box)
  } catch let f as LAError {
    throw ende(f)
  } catch let f as NSError where f.domain == NSOSStatusErrorDomain && [Int(errSecUserCanceled), Int(errSecInteractionNotAllowed)].contains(f.code) {
    throw Ende.abgebrochen
  } catch {
    melde(error)
    throw Ende.ungueltig
  }
}

// Fürs Protokoll der App: nur Herkunft und Nummer des Fehlers.
func melde(_ fehler: Error) {
  let f = fehler as NSError
  FileHandle.standardError.write(Data("\(f.domain) \(f.code)\n".utf8))
}

let befehl = CommandLine.arguments.dropFirst().first
guard ["available", "seal", "open", "confirm"].contains(befehl) else { exit(2) }
alarm(["open", "confirm"].contains(befehl) ? 60 : 5) // Ein vergessenes Fenster schließt sich, auch wenn die App schon weg ist. Alles andere hält den Passwortdialog nie lange auf.
do {
  try nutzbar()
  if befehl == "seal" { FileHandle.standardOutput.write(try verschliessen(eingabe(Verschliessen.self))) }
  if befehl == "open" { FileHandle.standardOutput.write(try oeffnen(eingabe(Oeffnen.self))) }
  if befehl == "confirm" { try bestaetigen(eingabe(Bestaetigen.self)) }
} catch let e as Ende { exit(e.rawValue) } catch {
  melde(error)
  exit(1)
}
