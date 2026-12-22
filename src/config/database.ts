import mongoose from "mongoose";

const connectDatabase = async (): Promise<void> => {
  const mongoUri = process.env.MONGO_URI;
  const environment = process.env.NODE_ENV;

  if (!mongoUri) {
    throw new Error("MONGO_URI is not defined");
  }

  if (
    environment !== "development" &&
    environment !== "production"
  ) {
    throw new Error("Invalid or missing NODE_ENV");
  }

  const dbName =
    environment === "production"
      ? "TaskFlow"
      : "TaskFlow_Development";

  try {
    const connection = await mongoose.connect(mongoUri, {
      dbName,
    });

    console.log("MongoDB connected successfully");
    console.log("Database:", connection.connection.name);
    console.log("Environment:", environment);
  } catch (error) {
    console.error("MongoDB connection failed");
    throw error;
  }
};

export default connectDatabase;