/** Landing page for the demo: pick a surface. Kamla ji's phone opens /elder directly. */
export function Home() {
  return (
    <main className="home">
      <img src="/icon.svg" alt="" width={72} height={72} />
      <h1>MedNurse</h1>
      <p>A voice-first medicine and daily-life companion, with a dashboard for family.</p>
      <div className="home-links">
        <a className="home-card" href="/elder">
          <strong>Elder app</strong>
          <span>One big mic button. Hindi and Hinglish. Each elder gets a private link from the admin.</span>
        </a>
        <a className="home-card" href="/caregiver">
          <strong>Caregiver dashboard</strong>
          <span>Doses, mood, symptoms and alerts. Log in with your phone number and PIN.</span>
        </a>
        <a className="home-card" href="/admin">
          <strong>Admin panel</strong>
          <span>Add and manage every patient, caregiver, link and elder phone.</span>
        </a>
      </div>
      <p className="home-note">Best in Chrome (desktop or Android). Allow the microphone when asked.</p>
    </main>
  );
}
