# Face photos for the e2e fake camera

`front.jpg`, `left.jpg`, `right.jpg`: person 001 of the **Face Research Lab London Set** — DeBruine, L. & Jones, B. (2017),
figshare, https://doi.org/10.6084/m9.figshare.5047666.v5, licence **CC BY 4.0** (https://creativecommons.org/licenses/by/4.0/).
The participants gave signed consent for use of their images in research and in altered forms.

Changes made: scaled to 480x480 and padded to a 640x480 webcam frame (edge pixels repeated), JPEG quality 80. `left.jpg` is the
set's `neutral_right_3quarter` photo and `right.jpg` its `neutral_left_3quarter` photo: the files are named by the person's OWN
direction of turn, which is what the check-in prompt asks for (the set names them the other way).

Used only by `attendance.e2e.mjs` and `kiosk.e2e.mjs`, which play them as a looping MJPEG clip through Chromium's
`--use-file-for-fake-video-capture`, so the on-device capture guidance sees a real face turning (front, right, front, left).
