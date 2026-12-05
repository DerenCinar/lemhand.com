<script setup></script>

<template>
  <main class="l-main">
    <!-- Header Section -->
    <div class="p-strip">
      <div class="row u-align-text--center">
        <div class="col-12">
          <h1>All LemHand Projects</h1>
          <p class="p-heading--4">
            Discover the powerful tools that shape the future of your digital
            life.
          </p>
        </div>
      </div>
    </div>

    <!-- Product Grid -->
    <div class="p-strip">
      <div class="row">
        <!-- LemHand Pages -->
        <div class="col-4">
          <div class="p-card u-no-padding">
            <div style="background: #1e1e1e; height: 160px; display: flex; align-items: center; justify-content: center; border-bottom: 1px solid #333;">
              <svg viewBox="0 0 24 24" width="64" height="64" fill="none">
                <path d="M17.5 2H6.5C5.4 2 4.5 2.9 4.5 4V20C4.5 21.1 5.4 22 6.5 22H17.5C18.6 22 19.5 21.1 19.5 20V4C19.5 2.9 18.6 2 17.5 2Z" fill="#007ACC" />
                <path d="M8 9.5L10.5 12L8 14.5" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
                <path d="M12 15H15.5" stroke="white" stroke-width="2" stroke-linecap="round" />
              </svg>
            </div>
            <div class="p-card__inner">
              <span class="p-chip is-readonly is-inline u-sv1">Developer</span>
              <h3>LemHand Pages</h3>
              <p class="p-card__content">
                VS Code Web environment. Build HTML, CSS, and JS web apps and share projects instantly with a link.
              </p>
              <div class="p-card__footer">
                <RouterLink to="/pages" class="p-button">Launch Pages</RouterLink>
              </div>
            </div>
          </div>
        </div>

        <!-- LemHand Internet -->
        <div class="col-4">
          <div class="p-card u-no-padding">
            <img
              class="p-card__image"
              src="/internetEOL_banner.png"
              alt="LemHand Internet"
            />
            <div class="p-card__inner">
              <span class="p-chip is-readonly is-inline u-sv1">Browser</span>
              <h3>LemHand Internet</h3>
              <p class="p-card__content">
                Experience the web without limits. Privacy-first browser built
                for speed and security. Protects you from trackers
                automatically.
              </p>
              <div class="p-card__footer">
                <a
                  href="https://web-bowser-ec6c6.web.app/"
                  target="_blank"
                  class="p-button"
                  >Download now</a
                >
              </div>
            </div>
          </div>
        </div>

        <!-- BusTracker -->
        <div class="col-4">
          <div class="p-card u-no-padding">
            <img
              class="p-card__image"
              src="/bustracker_banner.png"
              alt="BusTracker"
            />
            <div class="p-card__inner">
              <span class="p-chip is-readonly is-inline u-sv1">Mobility</span>
              <h3>BusTracker</h3>
              <p class="p-card__content">
                Never miss your ride. Real-time accuracy, offline schedules, and
                live transit maps all in one place.
              </p>
              <div class="p-card__footer">
                <RouterLink to="/bustracker" class="p-button"
                  >Launch Web App</RouterLink
                >
              </div>
            </div>
          </div>
        </div>

        <!-- LemHand Draw -->
        <div class="col-4">
          <div class="p-card u-no-padding">
            <img
              class="p-card__image"
              src="/draw_banner.png"
              alt="LemHand Draw"
            />
            <div class="p-card__inner">
              <span class="p-chip is-readonly is-inline u-sv1">Creative</span>
              <h3>LemHand Draw</h3>
              <p class="p-card__content">
                Professional creative tools. Designed for the modern artist.
                Features unlimited layers and brush customization.
              </p>
              <div class="p-card__footer">
                <a
                  href="https://drive.google.com/drive/folders/1Sf-zlXAhgixnsCynqq0EsUE8HMdXxA7G?usp=sharing"
                  target="_blank"
                  class="p-button"
                  >Get the app</a
                >
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="row u-sv2">
        <!-- LemHand Office -->
        <div class="col-4">
          <div class="p-card u-no-padding">
            <img
              class="p-card__image"
              src="/office_banner.png"
              alt="LemHand Office"
            />
            <div class="p-card__inner">
              <span class="p-chip is-readonly is-inline u-sv1"
                >Productivity</span
              >
              <h3>LemHand Office</h3>
              <p class="p-card__content">
                The complete productivity suite for your home and business.
                Includes LemWord, LemSheet, and LemPresent.
              </p>
              <div class="p-card__footer">
                <RouterLink to="/office" class="p-button"
                  >Launch Office Suite</RouterLink
                >
              </div>
            </div>
          </div>
        </div>

        <!-- Quizzy -->
        <div class="col-4">
          <div class="p-card u-no-padding">
            <img class="p-card__image" src="/quizzy_banner.png" alt="Quizzy" />
            <div class="p-card__inner">
              <span class="p-chip is-readonly is-inline u-sv1">Education</span>
              <h3>Quizzy</h3>
              <p class="p-card__content">
                Test your knowledge with our online quiz platform. Create,
                share, and compete in educational challenges.
              </p>
              <div class="p-card__footer">
                <a
                  href="https://quizzy-online.web.app"
                  target="_blank"
                  class="p-button"
                  >Play now</a
                >
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </main>
</template>
