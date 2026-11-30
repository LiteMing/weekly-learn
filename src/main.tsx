import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import { whiteboardBasename, whiteboardSlot } from "./whiteboard-context";
import { installWhiteboardTouch } from "./whiteboard-touch";
import "./styles.css";
import "./experience.css";
import "./plan.css";
import "./whiteboard.css";
if (whiteboardSlot !== null) installWhiteboardTouch();
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <BrowserRouter basename={whiteboardBasename}>
      <App />
    </BrowserRouter>
  </React.StrictMode>,
);
