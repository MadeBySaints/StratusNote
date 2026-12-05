import { useMemo, useState } from "react";
import { cleanTranscript, describeImpact } from "../lib/cleanup";
import { LANGUAGES } from "../lib/languages";
import { LANDING_DEMO_TEXT } from "../lib/sample";
import { Brand } from "./Brand";
import { Icon } from "./Icon";

interface LandingProps {
  onStart: () => void;
}

export function Landing({ onStart }: LandingProps) {
  const [raw, setRaw] = useState(LANDING_DEMO_TEXT);

  const demo = useMemo(() => {
    const result = cleanTranscript(raw, { tone: "neutral" });
    return { text: result.text, impact: describeImpact(result.impact) };
  }, [raw]);

  return (
    <div className="site">
      <header className="site-header">
        <div className="wrap header-inner">
          <a className="brand-link" href="/" onClick={(event) => { event.preventDefault(); window.scrollTo({ top: 0 }); }}>
            <Brand />
          </a>
          <nav className="main-nav" aria-label="Primary">
            <a href="#dictation">Dictation</a>
            <a href="#notetaker">Notetaker</a>
            <a href="#pricing">Pricing</a>
            <a href="#faq">FAQ</a>
          </nav>
          <div className="header-actions">
            <button className="btn ghost" type="button" onClick={onStart}>
              Open the app
            </button>
            <button className="btn gold" type="button" onClick={onStart}>
              Start free
            </button>
          </div>
        </div>
      </header>

      <main>
        <section className="hero wrap">
          <p className="eyebrow">Dictation · Notes · Meetings</p>
          <h1>
            Say it once.
            <br />
            <span className="grad">It’s written.</span>
          </h1>
          <p className="hero-sub">
            StratusNote types what you say, minus the ums, the false starts and the tangled sentences. Then it keeps
            the meeting notes, the decisions and the action items in one place. Free for everyone, {LANGUAGES.length}{" "}
            languages, running on your own machine.
          </p>
          <div className="hero-cta">
            <button className="btn gold big" type="button" onClick={onStart}>
              Start free <Icon name="arrow" size={18} />
            </button>
            <a className="btn outline big" href="#pricing">
              See the plans
            </a>
          </div>
          <p className="hero-trust">
            <b>Free forever</b> · No account needed · Your notes stay on your device
          </p>

          <div className="hero-shot" aria-label="Preview of the StratusNote workspace">
            <div className="shot-bar">
              <span className="dots" aria-hidden="true">
                <i /> <i /> <i />
              </span>
              <span>stratusnote.com/app</span>
              <span className="shot-spacer" />
              <span className="shot-live">
                <span className="live-dot" /> Recording
              </span>
            </div>
            <div className="shot-body">
              <aside className="shot-side">
                <span className="mini-label">Notes</span>
                <span className="mini-note active">
                  <Icon name="note" size={14} /> Welcome to StratusNote
                </span>
                <span className="mini-note">
                  <Icon name="meeting" size={14} /> Q4 launch sync
                </span>
                <span className="mini-note">
                  <Icon name="note" size={14} /> Packing list
                </span>
                <div className="mini-plan">
                  <Icon name="crown" size={14} />
                  <span>Free forever</span>
                </div>
              </aside>
              <div className="shot-main">
                <div className="shot-title">Launch notes</div>
                <p className="shot-raw">
                  so um I think we should meet at five, actually six, you know
                </p>
                <p className="shot-clean">
                  I think we should meet at 6pm.
                  <span className="caret" />
                </p>
                <div className="shot-dock">
                  <span className="shot-mic">
                    <Icon name="mic" size={18} />
                  </span>
                  <span className="wave" aria-hidden="true">
                    {Array.from({ length: 18 }).map((_, index) => (
                      <i key={index} style={{ animationDelay: `${index * 70}ms` }} />
                    ))}
                  </span>
                  <span className="shot-lang">English (US)</span>
                </div>
              </div>
              <aside className="shot-insights">
                <span className="mini-label">On this note</span>
                <div className="mini-card">
                  <strong>Summary</strong>
                  <p>The launch moves to the fourteenth; marketing owns the announcement.</p>
                </div>
                <div className="mini-card">
                  <strong>Action items</strong>
                  <p>· Review pricing page<br />· Send screenshots by Friday</p>
                </div>
                <span className="mini-chip">
                  <Icon name="shield" size={12} /> Stored on this device
                </span>
              </aside>
            </div>
          </div>

          <div className="stat-row">
            <div className="stat">
              <strong>3× faster</strong>
              <span>Speaking is roughly 150 words a minute; typing is about 45.</span>
            </div>
            <div className="stat">
              <strong>{LANGUAGES.length} languages</strong>
              <span>Switch the language, keep everything else the same.</span>
            </div>
            <div className="stat">
              <strong>1 shortcut</strong>
              <span>Hold Ctrl + Space, talk, release. The cleaned text appears.</span>
            </div>
            <div className="stat">
              <strong>$0 forever</strong>
              <span>Every feature is included, command mode too. No card, no trial.</span>
            </div>
          </div>
        </section>

        <section className="section" id="dictation">
          <div className="wrap">
            <div className="section-head">
              <p className="eyebrow">Dictation</p>
              <h2 className="section-title">Speak naturally. It writes like you meant it.</h2>
              <p className="section-lede">
                No punctuation gymnastics, no cleaning up after yourself. StratusNote listens the way you actually
                talk and writes the version you would have typed.
              </p>
            </div>
            <div className="feature-grid">
              <article className="feature">
                <span className="feature-icon">
                  <Icon name="mic" />
                </span>
                <h3>Dictate where you write</h3>
                <p>
                  Press the mic or hold Ctrl + Space. The cleaned text lands in the note you have open. Install the
                  desktop app once, then it opens like any other program.
                </p>
              </article>
              <article className="feature">
                <span className="feature-icon">
                  <Icon name="sparkle" />
                </span>
                <h3>Names, spelled right</h3>
                <p>
                  Add a client, a product or a piece of jargon to your dictionary once. Every dictation after that
                  gets the spelling right.
                </p>
              </article>
              <article className="feature">
                <span className="feature-icon">
                  <Icon name="globe" />
                </span>
                <h3>{LANGUAGES.length} languages</h3>
                <p>
                  From English and Spanish to Hindi, Arabic, Mandarin and Korean. Pick the language in the dock and
                  keep talking.
                </p>
              </article>
              <article className="feature">
                <span className="feature-icon">
                  <Icon name="zap" />
                </span>
                <h3>Quiet rooms, fast talkers</h3>
                <p>
                  Whisper it from a shared office or rush through a thought in one breath. You can stop mid-sentence
                  and start again.
                </p>
              </article>
            </div>
          </div>
        </section>

        <section className="section" id="cleanup">
          <div className="wrap">
            <div className="section-head">
              <p className="eyebrow">Refine</p>
              <h2 className="section-title">It edits while you speak.</h2>
              <p className="section-lede">
                Fillers disappear, “actually” corrects what came before it, and spoken numbers become a real list.
                The messy version below is cleaned by the same engine that runs in the app — right here, in the page.
              </p>
            </div>

            <div className="demo-grid">
              <div className="demo-card">
                <div className="demo-label">What you said</div>
                <textarea
                  className="demo-textarea"
                  value={raw}
                  onChange={(event) => setRaw(event.target.value)}
                  aria-label="Raw dictated text"
                  rows={7}
                />
                <div className="chips">
                  <span className="chip">um</span>
                  <span className="chip">you know</span>
                  <span className="chip">actually</span>
                  <span className="chip">first / second / third</span>
                </div>
              </div>
              <div className="demo-card clean-card">
                <div className="demo-label">
                  What StratusNote writes
                  <span className="live-tag">live</span>
                </div>
                <div className={`demo-output${demo.text ? "" : " placeholder"}`}>
                  {demo.text || "Start typing on the left to see the cleanup."}
                </div>
                <div className="chips">
                  {demo.impact.length ? (
                    demo.impact.map((item) => (
                      <span className="chip gold" key={item}>
                        <Icon name="check" size={12} /> {item}
                      </span>
                    ))
                  ) : (
                    <span className="chip">Nothing to clean up yet</span>
                  )}
                </div>
              </div>
            </div>

            <div className="feature-grid three">
              <article className="feature">
                <span className="feature-icon">
                  <Icon name="command" />
                </span>
                <h3>Backtrack mid-sentence</h3>
                <p>“Meet at five, actually six” becomes “Meet at six.” You do not have to delete anything by hand.</p>
              </article>
              <article className="feature">
                <span className="feature-icon">
                  <Icon name="list" />
                </span>
                <h3>Lists become lists</h3>
                <p>Say “first… second… third…” and the paragraph turns into numbered lines you can act on.</p>
              </article>
              <article className="feature">
                <span className="feature-icon">
                  <Icon name="wand" />
                </span>
                <h3>Punctuation, handled</h3>
                <p>
                  Pauses and tone become commas, full stops and question marks. You can also say “comma” or “new
                  paragraph” out loud.
                </p>
              </article>
            </div>
          </div>
        </section>

        <section className="section" id="personalize">
          <div className="wrap">
            <div className="section-head">
              <p className="eyebrow">Personalize</p>
              <h2 className="section-title">It learns how you talk, and how you sign off.</h2>
              <p className="section-lede">
                Your vocabulary, your shortcuts and your tone. Set them once and every note sounds like you wrote it
                on a good day.
              </p>
            </div>
            <div className="personalize-grid">
              <article className="pcard">
                <div className="pcard-head">
                  <span className="feature-icon small">
                    <Icon name="sparkle" size={16} />
                  </span>
                  <div>
                    <h3>Dictionary</h3>
                    <p>Say it your way. It writes it their way.</p>
                  </div>
                </div>
                <div className="dict-rows">
                  <div className="dict-row">
                    <span>stratus note</span>
                    <Icon name="arrow" size={14} />
                    <b>StratusNote</b>
                  </div>
                  <div className="dict-row">
                    <span>board hydra</span>
                    <Icon name="arrow" size={14} />
                    <b>BoardHydra</b>
                  </div>
                  <div className="dict-row">
                    <span>hunsinger</span>
                    <Icon name="arrow" size={14} />
                    <b>Hunsinger</b>
                  </div>
                </div>
              </article>

              <article className="pcard">
                <div className="pcard-head">
                  <span className="feature-icon small">
                    <Icon name="copy" size={16} />
                  </span>
                  <div>
                    <h3>Snippets</h3>
                    <p>The things you repeat, one phrase away.</p>
                  </div>
                </div>
                <div className="snippet-box">
                  <span>You say</span>
                  <b>“my signature”</b>
                </div>
                <div className="snippet-out">
                  Thanks,
                  <br />
                  Chris
                  <br />
                  StratusNote
                </div>
              </article>

              <article className="pcard">
                <div className="pcard-head">
                  <span className="feature-icon small">
                    <Icon name="wand" size={16} />
                  </span>
                  <div>
                    <h3>Styles</h3>
                    <p>Same thought, different room.</p>
                  </div>
                </div>
                <div className="tone-demo">
                  <span className="chip gold">Formal</span>
                  <p>“I would like to review the proposal before Friday.”</p>
                </div>
                <div className="tone-demo">
                  <span className="chip">Casual</span>
                  <p>“I want to look over the proposal before Friday.”</p>
                </div>
                <div className="tone-demo">
                  <span className="chip">Very casual</span>
                  <p>“want to look over the proposal before friday”</p>
                </div>
              </article>
            </div>
          </div>
        </section>

        <section className="section" id="notetaker">
          <div className="wrap split">
            <div className="split-copy">
              <p className="eyebrow">Notetaker</p>
              <h2 className="section-title">Meetings that end with notes, not homework.</h2>
              <p className="section-lede">
                Start a meeting note and keep talking. StratusNote keeps the transcript, labels the speakers you
                choose, then pulls out what was decided and who owes what — without a bot joining your call.
              </p>
              <ul className="check-list">
                <li>
                  <Icon name="check" size={16} /> Speaker labels you control
                </li>
                <li>
                  <Icon name="check" size={16} /> Summary, decisions and action items from the transcript
                </li>
                <li>
                  <Icon name="check" size={16} /> One note per meeting, searchable from the sidebar
                </li>
                <li>
                  <Icon name="check" size={16} /> Copy the whole note into any other tool
                </li>
              </ul>
              <button className="btn outline" type="button" onClick={onStart}>
                Write your first meeting note <Icon name="arrow" size={16} />
              </button>
            </div>
            <div className="meeting-card" aria-label="Example meeting note">
              <div className="meeting-head">
                <div>
                  <span className="mini-label">Meeting</span>
                  <strong>Q4 launch sync</strong>
                </div>
                <span className="chip gold">Live</span>
              </div>
              <div className="speaker-line">
                <span className="avatar a1">S1</span>
                <p>We decided to ship on the fourteenth. Marketing will prepare the announcement by Friday.</p>
              </div>
              <div className="speaker-line">
                <span className="avatar a2">S2</span>
                <p>I need to review the pricing page before we publish it. Sarah, can you send the screenshots?</p>
              </div>
              <div className="speaker-line">
                <span className="avatar a3">S3</span>
                <p>We agreed to keep the free plan unlimited for personal use.</p>
              </div>
              <div className="meeting-summary">
                <span className="mini-label">Pulled from the transcript</span>
                <div className="summary-row">
                  <Icon name="sparkle" size={14} />
                  <span>
                    <b>Summary</b> — Launch ships on the 14th; marketing owns the announcement.
                  </span>
                </div>
                <div className="summary-row">
                  <Icon name="check" size={14} />
                  <span>
                    <b>Decisions</b> — Free plan stays unlimited for personal use.
                  </span>
                </div>
                <div className="summary-row">
                  <Icon name="list" size={14} />
                  <span>
                    <b>Action items</b> — Review pricing page, send screenshots by Friday.
                  </span>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="section" id="command">
          <div className="wrap">
            <div className="section-head center">
              <p className="eyebrow">Command mode</p>
              <h2 className="section-title">Change it by asking.</h2>
              <p className="section-lede center">
                Select a sentence and tell StratusNote what you want. It rewrites the selection in place, so you can
                stay in the thought instead of reaching for the mouse.
              </p>
            </div>
            <div className="command-showcase">
              <div className="command-bubble">
                <Icon name="command" size={16} />
                “turn this into bullets and make it shorter”
              </div>
              <div className="command-flow" aria-hidden="true">
                <Icon name="arrow" size={18} />
              </div>
              <div className="command-result">
                <p>Launch plan, in order:</p>
                <p>1. Review the draft</p>
                <p>2. Add budget numbers</p>
                <p>3. Send to Sarah</p>
                <span className="mini-chip gold-chip">
                  <Icon name="check" size={12} /> Included for everyone
                </span>
              </div>
            </div>
            <div className="command-chips">
              {["Make this shorter", "Turn into bullets", "Make it formal", "Find the action items", "Summarize this"].map(
                (command) => (
                  <span className="chip" key={command}>
                    {command}
                  </span>
                ),
              )}
            </div>
          </div>
        </section>

        <section className="section" id="privacy">
          <div className="wrap">
            <div className="section-head">
              <p className="eyebrow">Privacy</p>
              <h2 className="section-title">Your notes are yours. Full stop.</h2>
              <p className="section-lede">
                No account, no third-party ads, no tracking pixels. Cleanup, summaries and searches run on this device,
                and your notes live on this device.
              </p>
            </div>
            <div className="feature-grid">
              <article className="feature">
                <span className="feature-icon">
                  <Icon name="lock" />
                </span>
                <h3>Nothing to sign up for</h3>
                <p>Open the app and start talking. There is no onboarding wall and no email required.</p>
              </article>
              <article className="feature">
                <span className="feature-icon">
                  <Icon name="shield" />
                </span>
                <h3>Cleanup stays local</h3>
                <p>Filler removal, corrections, lists, dictionary and summaries all run on your machine.</p>
              </article>
              <article className="feature">
                <span className="feature-icon">
                  <Icon name="trash" />
                </span>
                <h3>Delete anything</h3>
                <p>One click removes a note for good. Clear the workspace any time from Settings.</p>
              </article>
              <article className="feature">
                <span className="feature-icon">
                  <Icon name="globe" />
                </span>
                <h3>Honest about the mic</h3>
                <p>
                  In the desktop app, audio is transcribed on your machine by a local Whisper model — it never leaves
                  the computer. The browser build uses your browser’s speech engine instead.
                </p>
              </article>
            </div>
          </div>
        </section>

        <section className="section" id="pricing">
          <div className="wrap">
            <div className="section-head center">
              <p className="eyebrow">Pricing</p>
              <h2 className="section-title">Free. For everyone. No asterisk.</h2>
              <p className="section-lede center">
                Every feature, every language and every meeting is included. No account, no card, and no upgrade
                button hiding the good parts.
              </p>
            </div>

            <div className="free-offer">
              <div className="free-offer-head">
                <div>
                  <h3>StratusNote</h3>
                  <p className="plan-note">For everyone who thinks out loud</p>
                </div>
                <div className="price">
                  $0<small> / forever</small>
                </div>
              </div>
              <ul className="free-list">
                <li>
                  <Icon name="check" size={16} /> Unlimited dictation and cleanup
                </li>
                <li>
                  <Icon name="check" size={16} /> All {LANGUAGES.length} languages and every tone
                </li>
                <li>
                  <Icon name="check" size={16} /> Unlimited dictionary words and snippets
                </li>
                <li>
                  <Icon name="check" size={16} /> Unlimited notes and meeting notes
                </li>
                <li>
                  <Icon name="check" size={16} /> Command mode: rewrite by asking
                </li>
                <li>
                  <Icon name="check" size={16} /> Summaries, decisions and action items
                </li>
                <li>
                  <Icon name="check" size={16} /> Copy and export anywhere
                </li>
                <li>
                  <Icon name="check" size={16} /> No account, no card, no tracking
                </li>
              </ul>
              <button className="btn gold big full" type="button" onClick={onStart}>
                Start writing free <Icon name="arrow" size={18} />
              </button>
              <p className="pricing-foot">Free software, built in the open. Share it with someone who thinks out loud.</p>
            </div>
          </div>
        </section>

        <section className="section" id="faq">
          <div className="wrap narrow">
            <div className="section-head">
              <p className="eyebrow">FAQ</p>
              <h2 className="section-title">Questions, answered.</h2>
            </div>
            <div className="faq">
              <details>
                <summary>Is StratusNote really free?</summary>
                <p>
                  Yes. Every feature is free: unlimited dictation, cleanup, all {LANGUAGES.length} languages and tone
                  styles, unlimited dictionary words and snippets, unlimited notes and meetings, and command mode.
                  There is no paid tier, no trial and no card.
                </p>
              </details>
              <details>
                <summary>Do I need an account?</summary>
                <p>
                  No. The app opens straight into your workspace and keeps notes on the machine it runs on. That
                  also means your notes are local — export anything you want to keep elsewhere.
                </p>
              </details>
              <details>
                <summary>Where does my audio go when I dictate?</summary>
                <p>
                  The desktop app transcribes audio on the machine with Whisper: nothing is uploaded and the audio is
                  not stored. The browser build uses your browser’s speech engine, which in Chrome means audio goes to
                  Google’s speech service. Either way, cleanup, dictionary, snippets and summaries run locally.
                </p>
              </details>
              <details>
                <summary>Does it work offline?</summary>
                <p>
                  The desktop app works offline, including dictation, once the speech model has downloaded on first
                  use. Dictation in the browser needs a connection because the browser’s speech service is remote.
                  Either way, the app can play a sample so you can see the cleanup in action.
                </p>
              </details>
              <details>
                <summary>Can I use it on my phone?</summary>
                <p>
                  The packaged app is for Windows. The same interface also runs in a modern desktop browser if you
                  prefer. On Android Chrome, dictation uses the browser speech engine; on iPhone, Safari’s speech
                  support varies, so the sample and manual editing are there as a fallback.
                </p>
              </details>
              <details>
                <summary>How do summaries and action items work?</summary>
                <p>
                  They are pulled from the transcript with an on-device extractive pass: key sentences by term
                  frequency, plus sentences that read like decisions or commitments. It is fast, private and free of
                  API keys — and you can always edit the result.
                </p>
              </details>
            </div>
          </div>
        </section>

        <section className="section cta-section">
          <div className="wrap">
            <div className="cta-panel">
              <p className="eyebrow">Your next note</p>
              <h2 className="section-title">One thought away from written.</h2>
              <p className="section-lede center">
                Open the workspace, press the mic and say the thing you have been holding in your head all morning.
              </p>
              <div className="hero-cta">
                <button className="btn gold big" type="button" onClick={onStart}>
                  Start free <Icon name="arrow" size={18} />
                </button>
                <a className="btn outline big" href="#pricing">
                  What’s included
                </a>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="site-footer">
        <div className="wrap footer-grid">
          <div className="footer-brand">
            <Brand />
            <p>Dictation and notes, written at the speed you think.</p>
            <span className="mini-chip">
              <Icon name="shield" size={12} /> Free forever, no tracking, no account
            </span>
          </div>
          <div className="footer-col">
            <strong>Product</strong>
            <a href="#dictation">Dictation</a>
            <a href="#cleanup">Cleanup</a>
            <a href="#notetaker">Notetaker</a>
            <a href="#pricing">Pricing</a>
          </div>
          <div className="footer-col">
            <strong>Get started</strong>
            <a href="#/app" onClick={(event) => { event.preventDefault(); onStart(); }}>Open the app</a>
            <a href="#faq">FAQ</a>
            <a href="#privacy">Privacy</a>
          </div>
        </div>
        <div className="wrap footer-bottom">
          <span>© {new Date().getFullYear()} StratusNote.</span>
          <span>Built for people who think out loud.</span>
        </div>
      </footer>
    </div>
  );
}
