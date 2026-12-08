// Shared brand panel for login/register.
import { html, icon } from '../../core/ui.js';

export function brandPanel({ heading = 'Live classes that actually notice you.', text = 'Small batches of at most six students, expert teachers and everything you need in one place — schedule, materials and doubt-solving.' } = {}) {
  return html`<section class="auth__brand" aria-label="About VIDYORA">
    <a class="sidebar__brand" href="/">
      <span class="brand-mark" aria-hidden="true">V</span>
      <span class="brand-text"><span class="brand-name">VIDYORA</span><span class="brand-tag">Learn. Grow. Achieve.</span></span>
    </a>
    <div class="auth__pitch">
      <h2>${heading}</h2>
      <p>${text}</p>
      <ul class="auth__points">
        <li>${icon('users', 20)}<span>Max 6 students per batch — every learner gets attention.</span></li>
        <li>${icon('video', 20)}<span>Live classes with recordings to revise anytime.</span></li>
        <li>${icon('message', 20)}<span>Ask doubts and get answers from your own teachers.</span></li>
      </ul>
    </div>
    <div class="auth__foot">School · Competitive exams · Nursing &nbsp;—&nbsp; <a href="/">Visit vidyora website</a></div>
  </section>`;
}

/** Show the dev-only demo account hint only on local hosts. */
export function isDevHost() {
  return ['localhost', '127.0.0.1', '::1', '[::1]'].includes(window.location.hostname) || window.location.hostname.endsWith('.local');
}
