# React frontend preview

The React/Vite frontend and FastAPI backend are separate folders. In local
development, Vite serves the frontend and proxies API requests to FastAPI. The
production Docker image builds React and serves it from FastAPI on the same
origin, preserving the existing session-cookie behavior.

## Run locally

Start the backend in one PowerShell terminal from the repository root:

```powershell
Set-Location backend
python -m pip install -r requirements.txt
python -m uvicorn main:app --reload --host 127.0.0.1 --port 8000
```

In a second terminal, start the frontend:

```powershell
Set-Location frontend
npm ci
npm run dev -- --host 127.0.0.1
```

Open the Vite URL printed in the terminal (normally
`http://127.0.0.1:5173`). The Vite proxy forwards API, invoice, health, manifest
and service-worker requests to `http://127.0.0.1:8000`. Set
`VITE_API_PROXY_TARGET` if the backend listens on a different address.

Sign in with an account already configured in the backend. The session remains
in the backend's HttpOnly cookie; refreshing the frontend asks the backend to
restore the session.

## Verify the frontend

```powershell
Set-Location frontend
npm run build
npm run lint
npm test
```

The production FastAPI homepage serves `frontend/dist`; build it with
`npm run build` before starting FastAPI directly. Render builds the frontend
and backend together from the root `Dockerfile`.
