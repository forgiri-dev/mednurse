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
          <span>One big mic button. Hindi and Hinglish. Open this on her phone.</span>
        </a>
        <a className="home-card" href="/caregiver">
          <strong>Caregiver dashboard</strong>
          <span>Doses, mood, symptoms and alerts. Needs the caregiver PIN.</span>
        </a>
      </div>
      <p className="home-note">Best in Chrome (desktop or Android). Allow the microphone when asked.</p>
    </main>
  );
}
