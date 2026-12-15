// contact.js - Contact form handler for contact.html
document.addEventListener('DOMContentLoaded', () => {
  const contactForm = document.getElementById('contact-form');
  const formStatus = document.getElementById('form-status');
  if (!contactForm || !formStatus) return;

  contactForm.addEventListener('submit', async (e) => {
    e.preventDefault();

    const submitBtn = contactForm.querySelector('button[type="submit"]');
    const originalText = submitBtn.textContent;

    submitBtn.textContent = 'Sending Message...';
    submitBtn.disabled = true;
    formStatus.hidden = true;
    formStatus.textContent = '';
    formStatus.className = 'status-box';

    const formData = {
      name: document.getElementById('name').value.trim(),
      email: document.getElementById('email').value.trim(),
      subject: document.getElementById('subject').value.trim(),
      message: document.getElementById('message').value.trim()
    };

    try {
      const response = await fetch('/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formData)
      });

      const result = await response.json().catch(() => ({}));

      if (response.ok) {
        formStatus.className = 'status-box status-box--success';
        formStatus.textContent = result.message || 'Thank you! Your message has been sent successfully.';
        formStatus.hidden = false;
        contactForm.reset();
      } else {
        formStatus.className = 'status-box status-box--error';
        formStatus.textContent =
          result.error || 'Failed to send message. Please call or text (571) 279-8040 directly.';
        formStatus.hidden = false;
      }
    } catch (error) {
      console.error('Submission error:', error);
      formStatus.className = 'status-box status-box--error';
      formStatus.textContent =
        'A network error occurred. Please call or text (571) 279-8040 directly.';
      formStatus.hidden = false;
    } finally {
      submitBtn.textContent = originalText;
      submitBtn.disabled = false;
    }
  });
});
