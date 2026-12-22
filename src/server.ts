import { tick } from "./notifications";
import "dotenv/config";

import app from "./app";
import connectDatabase from "./config/database";

const PORT = Number(process.env.PORT) || 5000;

const start = async (): Promise<void> => {
  try {
    if (
      !process.env.JWT_SECRET ||
      (process.env.NODE_ENV === "production" &&
        (!process.env.CLIENT_URL?.startsWith("https://") ||
          process.env.JWT_SECRET.length < 32))
    )
      throw Error("Check production environment");
    await connectDatabase();
    if(process.env.PUSH_SCHEDULE !== "off"){
      const {pushTick}=await import("./Push");
      void pushTick();
      setInterval(()=>void pushTick(),60000).unref();
    }
    if (process.env.WORKER === "on") {
      void tick();
      setInterval(tick, 60000);
    }
    app.listen(PORT, "0.0.0.0", () => {
      console.log(`🚀 TaskFlow API running on port ${PORT}`);
      console.log(`🌐 http://localhost:${PORT}`);
    });
  } catch (error) {
    console.error(
      "❌ Failed to start TaskFlow",
      error instanceof Error ? error.name : "Configuration",
    );
    process.exit(1);
  }
};

start();
