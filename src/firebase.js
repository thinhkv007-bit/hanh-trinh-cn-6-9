import { initializeApp } from "firebase/app";
import { getDatabase } from "firebase/database";

const firebaseConfig = {
  apiKey: "AIzaSyDk6IjQhGzn6l9-fxpfdffz3lz9SjqmhAo",
  authDomain: "hanh-trinh-cn-6-9.firebaseapp.com",
  databaseURL: "https://hanh-trinh-cn-6-9-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "hanh-trinh-cn-6-9",
  storageBucket: "hanh-trinh-cn-6-9.firebasestorage.app",
  messagingSenderId: "991337081895",
  appId: "1:991337081895:web:231eb6485dd1b61d293202",
  measurementId: "G-KSQHFNYHXQ",
};

const app = initializeApp(firebaseConfig);
export const db = getDatabase(app);
