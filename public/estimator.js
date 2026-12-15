// estimator.js - Interactive service time & cost estimator for index.html
document.addEventListener('DOMContentLoaded', () => {
  const buttons = document.querySelectorAll('.estimator-btn');
  const rateEl = document.getElementById('est-rate');
  const durationEl = document.getElementById('est-duration');
  const totalEl = document.getElementById('est-total');
  const descEl = document.getElementById('est-desc');

  if (!buttons.length || !rateEl || !durationEl || !totalEl || !descEl) return;

  buttons.forEach((btn) => {
    btn.addEventListener('click', () => {
      buttons.forEach((other) => other.setAttribute('aria-pressed', 'false'));
      btn.setAttribute('aria-pressed', 'true');

      rateEl.textContent = btn.dataset.rate || '';
      durationEl.textContent = btn.dataset.duration || '';
      totalEl.textContent = btn.dataset.total || '';
      descEl.textContent = btn.dataset.desc || '';
    });
  });
});
