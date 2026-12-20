# Maestro

Maestro is a browser-based conducting prototype. Point with your right index finger to cue a section. Move your left wrist to register beats and change the cued track’s volume. The tempo estimate does not change playback speed.

## Run locally

Run `npm ci` and `npm start` from this directory, then open [localhost:3000](http://localhost:3000).

1. Start the camera and grant permission.
2. Add audio to the sections you want to hear. Use stems with matching start points and durations.
3. Click **Play orchestra**. Set the level of the other sections with **Background volume**.

Section artwork lives in `public/section-images`. The interface is in `src/components`, camera tracking is in `src/hooks`, and beat, tempo, and dynamics analysis is in `src/motion`.

Run `npm test -- --watchAll=false` for tests and `npm run build` for a production build. The wrist sensor is planned future work.
