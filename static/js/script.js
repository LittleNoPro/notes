// Add copy button to <pre> blocks
document.addEventListener("DOMContentLoaded", function () {
  const preBlocks = document.querySelectorAll("pre");

  preBlocks.forEach(function (block) {
    const copyButton = document.createElement("button");
    copyButton.classList.add("copy-button");

    // copy and check SVG icons
    const svgCopy =
      '<svg aria-hidden="true" focusable="false" role="img" viewBox="0 0 16 16" width="1rem" height="1rem" fill="currentColor" class="octicon octicon-copy"><path d="M0 6.75C0 5.784.784 5 1.75 5h1.5a.75.75 0 0 1 0 1.5h-1.5a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-1.5a.75.75 0 0 1 1.5 0v1.5A1.75 1.75 0 0 1 9.25 16h-7.5A1.75 1.75 0 0 1 0 14.25Z"></path><path d="M5 1.75C5 .784 5.784 0 6.75 0h7.5C15.216 0 16 .784 16 1.75v7.5A1.75 1.75 0 0 1 14.25 11h-7.5A1.75 1.75 0 0 1 5 9.25Zm1.75-.25a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-7.5a.25.25 0 0 0-.25-.25Z"></path></svg>';
    const svgCopied =
      '<svg aria-hidden="true" focusable="false" role="img" viewBox="0 0 16 16" width="1rem" height="1rem" fill="currentColor" class="octicon octicon-check"><path d="M13.78 4.22a.75.75 0 0 1 0 1.06l-7.25 7.25a.75.75 0 0 1-1.06 0L2.22 9.28a.751.751 0 0 1 .018-1.042.751.751 0 0 1 1.042-.018L6 10.94l6.72-6.72a.75.75 0 0 1 1.06 0Z"></path></svg>';

    copyButton.innerHTML = svgCopy;

    let resetTimer = null;

    copyButton.addEventListener("click", function () {
      const textToCopy = block.innerText;

      // Show the check only after the clipboard write succeeded, and keep a
      // single reset timer so rapid clicks do not stack timeouts.
      navigator.clipboard
        .writeText(textToCopy)
        .then(() => {
          copyButton.innerHTML = svgCopied;
          clearTimeout(resetTimer);
          resetTimer = setTimeout(() => {
            copyButton.innerHTML = svgCopy;
          }, 2000);
        })
        .catch((err) => {
          console.error("Unable to copy text to clipboard", err);
          clearTimeout(resetTimer);
          copyButton.innerHTML = svgCopy;
        });
    });

    // Mount the button on a non-scrolling wrapper, not on the <pre> itself:
    // <pre> has overflow-x: auto, so an absolutely positioned child scrolls
    // with the code and ends up covering characters mid-line.
    const wrapper = document.createElement("div");
    wrapper.classList.add("code-wrapper");
    block.parentNode.insertBefore(wrapper, block);
    wrapper.appendChild(block);
    wrapper.appendChild(copyButton);
  });
});

document.addEventListener("DOMContentLoaded", function () {
  const imageOnlyParagraphs = document.querySelectorAll(".content p");

  imageOnlyParagraphs.forEach(function (paragraph) {
    if (
      paragraph.children.length === 1 &&
      paragraph.firstElementChild &&
      paragraph.firstElementChild.tagName === "IMG" &&
      paragraph.textContent.trim() === ""
    ) {
      paragraph.style.textAlign = "center";
      paragraph.firstElementChild.style.display = "inline-block";
      paragraph.firstElementChild.style.margin = "1rem auto";
      paragraph.firstElementChild.style.maxWidth = "100%";
      paragraph.firstElementChild.style.height = "auto";
    }
  });
});

// Dark mode toggle
let darkMode = localStorage.getItem("darkMode");
const darkModeToggle = document.querySelectorAll("#dark-mode-toggle");

const enableDarkMode = () => {
  document.body.classList.add("darkmode");
  localStorage.setItem("darkMode", "enabled");
};

const disableDarkMode = () => {
  document.body.classList.remove("darkmode");
  localStorage.setItem("darkMode", "disabled");
};

if (darkMode === "enabled") {
  enableDarkMode();
} else {
  disableDarkMode();
}

darkModeToggle.forEach((toggle) => {
  toggle.addEventListener("click", () => {
    darkMode = localStorage.getItem("darkMode");
    if (darkMode !== "enabled") {
      enableDarkMode();
    } else {
      disableDarkMode();
    }
  });
});

// Scroll to top button
var backToTopBtn = document.getElementById("back-to-top");

function topFunction() {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  window.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
}
