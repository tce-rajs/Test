# TaskSnap — AI-Powered Team Task Manager

TaskSnap makes software task documentation effortless: describe work in rough language from your **terminal**, **any browser tab**, or the **main web view**, review/edit the AI-formatted issue, and confirm in one keystroke.

## Ways to Add Tasks in Seconds

### 1. From Your Terminal / IDE (No Browser Needed)

```bash
npm install
npm run build
npm link

# Log a task right from any directory:
tasksnap "fixed jwt expiry bug on /api/auth/refresh in safari mobile"
```

Press **`Enter`** to confirm & create the GitHub Issue, **`e`** to tweak the title/description inline, or **`c`** to cancel.

### 2. From Any Browser Tab (`?quick=1` + Bookmarklet)

- Click **Add Anywhere** in the app header and drag **`+ TaskSnap Quick Add`** to your bookmarks bar.
- Clicking it on any webpage captures your highlighted text into a compact `/?quick=1&text=...` popup—glance and press **`Ctrl/Cmd + Enter`** to submit.

### 3. Main Web App

```bash
npm run dev
```

- Frontend: `http://localhost:5173`
- API server: `http://localhost:3001`

### Production Build & Start

```bash
npm run build
npm start
```

### Configuration (Optional)

Copy `.env.example` to `.env` or click the **Settings** icon in the top-right corner of the app:

- `GITHUB_REPOSITORY=your-org/your-team-repo`
- `GITHUB_TOKEN=ghp_...`
- One of `GEMINI_API_KEY`, `OPENAI_API_KEY`, or `ANTHROPIC_API_KEY` (or use the built-in local refiner with zero keys).

## Tests

```bash
npm test
npm run typecheck
```
