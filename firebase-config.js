import { initializeApp } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";
import { getStorage } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-storage.js";

const firebaseConfig = {
  apiKey: "AIzaSyBgfH8tFkpgkFPiysjZ_iFeVW1CXLdEEMk",
  authDomain: "sheetorbit.firebaseapp.com",
  projectId: "sheetorbit",
  storageBucket: "sheetorbit.firebasestorage.app",
  messagingSenderId: "239673970194",
  appId: "1:239673970194:web:fd7ccfbdee4689a6b212cb"
};

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
export const storage = getStorage(app);