// The signed-in app's screen styles (home, shell, profile). Imported by the app chunk (AppWithData) and the labs, not by
// main.tsx: the landing page, help, legal pages and the kiosk do not download them. Rules those pages share live in
// shell/shared.css, which main.tsx loads for every page.
import './home/home.css';
import './shell/shell.css';
import './profile/profile.css';
