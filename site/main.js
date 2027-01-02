// The button is hidden without JavaScript, since it would do nothing.
const box = document.querySelector('.copy');
const button = box.querySelector('button');
const status = box.querySelector('[role="status"]');
let timer;

button.addEventListener('click', async () => {
  clearTimeout(timer);
  status.textContent = '';
  let message = button.dataset.copied;
  try {
    await navigator.clipboard.writeText(document.getElementById('command').textContent.trim());
  } catch {
    message = button.dataset.failed;
  }
  requestAnimationFrame(() => (status.textContent = message));
  timer = setTimeout(() => (status.textContent = ''), 3000);
});

box.hidden = false;
