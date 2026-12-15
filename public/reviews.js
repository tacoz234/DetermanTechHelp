// reviews.js - Safe review fetching, rendering, and submission for reviews.html
document.addEventListener('DOMContentLoaded', () => {
  const container = document.getElementById('reviews-container');
  const reviewForm = document.getElementById('review-form');
  const statusBox = document.getElementById('review-status');

  function buildReviewCard(review, label) {
    const card = document.createElement('article');
    card.className = 'card review-card';

    const top = document.createElement('div');
    const stars = document.createElement('div');
    stars.className = 'stars';
    stars.setAttribute('aria-label', '5 out of 5 stars');
    stars.textContent = '★★★★★';
    top.appendChild(stars);

    const quote = document.createElement('p');
    quote.className = 'review-card__quote';
    quote.textContent = `“${review.text}”`;
    top.appendChild(quote);

    const author = document.createElement('div');
    author.className = 'review-card__author';

    const initial = document.createElement('div');
    initial.className = 'review-card__initial';
    initial.setAttribute('aria-hidden', 'true');
    initial.textContent = (review.name.trim().charAt(0) || 'N').toUpperCase();

    const authorInfo = document.createElement('div');
    const nameEl = document.createElement('div');
    nameEl.className = 'review-card__name';
    nameEl.textContent = review.name;

    const metaEl = document.createElement('div');
    metaEl.className = 'review-card__meta';
    metaEl.textContent = label || 'Verified Neighbor';

    authorInfo.append(nameEl, metaEl);
    author.append(initial, authorInfo);
    card.append(top, author);
    return card;
  }

  function renderReviews(reviews) {
    if (!container) return;
    container.textContent = '';

    if (!Array.isArray(reviews) || reviews.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'card text-center';
      empty.textContent = 'No reviews found yet. Be the first to leave one below!';
      container.appendChild(empty);
      return;
    }

    let renderedCount = 0;
    reviews.forEach((review) => {
      if (!review || typeof review.name !== 'string' || typeof review.text !== 'string') return;
      if (review.name.toLowerCase().includes('adam p')) return;
      renderedCount += 1;
      container.appendChild(buildReviewCard(review, `Verified Neighbor • Review #${renderedCount}`));
    });

    if (renderedCount === 0) {
      const empty = document.createElement('div');
      empty.className = 'card text-center';
      empty.textContent = 'No reviews found yet. Be the first to leave one below!';
      container.appendChild(empty);
    }
  }

  async function fetchReviews() {
    let reviews = null;
    try {
      const response = await fetch('/get-reviews');
      if (response.ok) {
        reviews = await response.json();
      }
    } catch (err) {
      // Fallback to static reviews.json below
    }

    if (!Array.isArray(reviews)) {
      try {
        const fallbackRes = await fetch('reviews.json');
        if (fallbackRes.ok) {
          reviews = await fallbackRes.json();
        }
      } catch (err) {
        console.error('Unable to load reviews:', err);
      }
    }

    if (Array.isArray(reviews)) {
      renderReviews(reviews);
    } else if (container) {
      container.textContent = '';
      const errDiv = document.createElement('div');
      errDiv.className = 'card text-center';
      errDiv.textContent = 'Unable to load reviews right now. Please refresh shortly.';
      container.appendChild(errDiv);
    }
  }

  if (reviewForm && statusBox) {
    reviewForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const nameInput = document.getElementById('review-name');
      const textInput = document.getElementById('review-text');
      const submitBtn = reviewForm.querySelector('button[type="submit"]');
      const name = nameInput.value.trim();
      const text = textInput.value.trim();

      if (!name || !text) return;

      const originalText = submitBtn.textContent;
      submitBtn.disabled = true;
      submitBtn.textContent = 'Submitting Review...';
      statusBox.hidden = true;
      statusBox.className = 'status-box';

      try {
        const response = await fetch('/add-review', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, text })
        });
        const result = await response.json().catch(() => ({}));

        if (response.ok) {
          statusBox.className = 'status-box status-box--success';
          statusBox.textContent = 'Thank you! Your review has been posted.';
          statusBox.hidden = false;
          reviewForm.reset();
          await fetchReviews();
        } else {
          statusBox.className = 'status-box status-box--error';
          statusBox.textContent = result.error || 'Could not submit your review. Please try again.';
          statusBox.hidden = false;
        }
      } catch (error) {
        console.error('Review submission error:', error);
        statusBox.className = 'status-box status-box--error';
        statusBox.textContent = 'A network error occurred while saving your review. Please try again shortly.';
        statusBox.hidden = false;
      } finally {
        submitBtn.textContent = originalText;
        submitBtn.disabled = false;
      }
    });
  }

  fetchReviews();
});
