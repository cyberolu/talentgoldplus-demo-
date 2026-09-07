import { auth, db, storage } from "./firebase.js";

import {
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/12.13.0/firebase-auth.js";

import {
  collection,
  addDoc,
  query,
  orderBy,
  onSnapshot,
  doc,
  getDoc,
  updateDoc,
  arrayUnion,
  arrayRemove,
  serverTimestamp,
  getDocs
} from "https://www.gstatic.com/firebasejs/12.13.0/firebase-firestore.js";

import {
  ref,
  uploadBytes,
  getDownloadURL
} from "https://www.gstatic.com/firebasejs/12.13.0/firebase-storage.js";

const postForm = document.getElementById("communityPostForm");
const postText = document.getElementById("postText");
const postMedia = document.getElementById("postMedia");
const chooseMediaBtn = document.getElementById("chooseMediaBtn");
const selectedMediaName = document.getElementById("selectedMediaName");
const communityFeed = document.getElementById("communityFeed");
const postUserImage = document.getElementById("postUserImage");

const MAX_IMAGE_SIZE = 10 * 1024 * 1024;
const MAX_VIDEO_SIZE = 50 * 1024 * 1024;

let mediaPreviewUrl = null;

let currentUser = null;
let currentUserData = null;
let unsubscribePosts = null;

onAuthStateChanged(auth, async (user) => {
  if (!user) {
    window.location.href = "/login";
    return;
  }

  currentUser = user;

  const userSnap = await getDoc(doc(db, "users", user.uid));

  if (userSnap.exists()) {
    currentUserData = userSnap.data();

    if (postUserImage) {
      postUserImage.src =
        currentUserData.profileImage &&
        currentUserData.profileImage.startsWith("http")
          ? currentUserData.profileImage
          : "../assets/images/avatar-placeholder.png";
    }
  }

  loadCommunityPosts();
});

document.addEventListener("click", async (e) => {
  const button = e.target.closest(".report-post-btn");

  if (!button) return;

  const postId = button.dataset.postId;

  const reason = prompt("Why are you reporting this post?");

  if (!reason) return;

  try {
    await addDoc(
      collection(db, "reports"),
      {
        type: "community_post",
        itemId: postId,
        reportedPostText: button.dataset.postText || "",
        reportedPostMedia: button.dataset.postMedia || "",
        reportedPostAuthor: button.dataset.postAuthor || "",
        reportedBy: currentUser.uid,
        reportedByName:
          currentUserData?.fullName ||
          currentUserData?.name ||
          "Unknown User",
        reason,
        status: "open",
        createdAt: serverTimestamp()
      }
    );

    alert("Report submitted. Thank you.");
  } catch (error) {
    console.error(error);
    alert(error.message);
  }
});

document.addEventListener("click", async (e) => {

  const button = e.target.closest(".share-post-btn");

  if (!button) return;

  const postId =
    button.dataset.postId;

  const postText =
    button.dataset.postText || "";

  const shareUrl =
    `${window.location.origin}${window.location.pathname}?post=${postId}`;

  const shareData = {
    title: "TalentGoldPlus Community Post",
    text: postText || "Check out this TalentGoldPlus community post.",
    url: shareUrl
  };

  try {

    if (navigator.share) {

      await navigator.share(shareData);

      return;
    }

    await navigator.clipboard.writeText(shareUrl);

    alert("Post link copied to clipboard.");

  } catch (error) {

    console.error(error);

    await navigator.clipboard.writeText(shareUrl);

    alert("Post link copied to clipboard.");

  }

});

if (chooseMediaBtn && postMedia) {
  chooseMediaBtn.addEventListener("click", () => {
    postMedia.click();
  });
}

if (postMedia) {
  postMedia.addEventListener("change", () => {
    const file = postMedia.files?.[0];

    // Remove any previous preview URL
    if (mediaPreviewUrl) {
      URL.revokeObjectURL(mediaPreviewUrl);
      mediaPreviewUrl = null;
    }

    const oldPreview = document.getElementById("communityMediaPreview");

    if (oldPreview) {
      oldPreview.remove();
    }

    if (!file) {
      if (selectedMediaName) {
        selectedMediaName.textContent = "";
      }

      return;
    }

    const isImage = file.type.startsWith("image/");
    const isVideo = file.type.startsWith("video/");

    if (!isImage && !isVideo) {
      alert("Please choose an image or video file.");
      postMedia.value = "";

      if (selectedMediaName) {
        selectedMediaName.textContent = "";
      }

      return;
    }

    if (isImage && file.size > MAX_IMAGE_SIZE) {
      alert("Images must be 10 MB or smaller.");
      postMedia.value = "";

      if (selectedMediaName) {
        selectedMediaName.textContent = "";
      }

      return;
    }

    if (isVideo && file.size > MAX_VIDEO_SIZE) {
      alert("Videos must be 50 MB or smaller.");
      postMedia.value = "";

      if (selectedMediaName) {
        selectedMediaName.textContent = "";
      }

      return;
    }

    if (selectedMediaName) {
      const sizeMB = (file.size / (1024 * 1024)).toFixed(1);

      selectedMediaName.textContent =
        `${file.name} (${sizeMB} MB)`;
    }

    mediaPreviewUrl = URL.createObjectURL(file);

    const preview = document.createElement("div");

    preview.id = "communityMediaPreview";
    preview.className = "community-media-preview";

    if (isImage) {
      const image = document.createElement("img");

      image.src = mediaPreviewUrl;
      image.alt = "Selected photo preview";
      image.className = "community-preview-media";

      preview.appendChild(image);
    }

    if (isVideo) {
      const video = document.createElement("video");

      video.src = mediaPreviewUrl;
      video.controls = true;
      video.preload = "metadata";
      video.className = "community-preview-media";

      preview.appendChild(video);
    }

    const removeButton = document.createElement("button");

    removeButton.type = "button";
    removeButton.className = "remove-community-media";
    removeButton.textContent = "Remove";

    removeButton.addEventListener("click", () => {
      postMedia.value = "";

      if (mediaPreviewUrl) {
        URL.revokeObjectURL(mediaPreviewUrl);
        mediaPreviewUrl = null;
      }

      preview.remove();

      if (selectedMediaName) {
        selectedMediaName.textContent = "";
      }
    });

    preview.appendChild(removeButton);

    if (selectedMediaName) {
      selectedMediaName.insertAdjacentElement(
        "afterend",
        preview
      );
    } else {
      postForm.appendChild(preview);
    }
  });
}

if (postForm) {
  postForm.addEventListener("submit", async (e) => {
    e.preventDefault();

    const text = postText.value.trim();
    const file = postMedia.files[0];

    if (file) {
  const isImage = file.type.startsWith("image/");
  const isVideo = file.type.startsWith("video/");

  if (!isImage && !isVideo) {
    alert("Please choose an image or video file.");
    return;
  }

  if (isImage && file.size > MAX_IMAGE_SIZE) {
    alert("Images must be 10 MB or smaller.");
    return;
  }

  if (isVideo && file.size > MAX_VIDEO_SIZE) {
    alert("Videos must be 50 MB or smaller.");
    return;
  }
}

    if (!text && !file) {
      alert("Please write something or choose a photo/video.");
      return;
    }

    try {
      let mediaUrl = "";
      let mediaType = "";

      if (file) {
        const safeFileName = file.name.replaceAll(" ", "-");

        const mediaRef = ref(
          storage,
          `communityPosts/${currentUser.uid}/${Date.now()}-${safeFileName}`
        );

        await uploadBytes(mediaRef, file);

        mediaUrl = await getDownloadURL(mediaRef);

        mediaType = file.type.startsWith("video")
          ? "video"
          : "image";
      }

      await addDoc(collection(db, "communityPosts"), {
        userId: currentUser.uid,
        name:
          currentUserData?.fullName ||
          currentUserData?.name ||
          "TalentGoldPlus User",
        role: currentUserData?.role || "Member",
        profileImage: currentUserData?.profileImage || "",
        text,
        mediaUrl,
        mediaType,
        likes: [],
        hidden: false,
        createdAt: serverTimestamp()
      });

      postText.value = "";
      postMedia.value = "";

      if (selectedMediaName) {
        selectedMediaName.textContent = "";
      }

      const preview =
  document.getElementById("communityMediaPreview");

if (preview) {
  preview.remove();
}

if (mediaPreviewUrl) {
  URL.revokeObjectURL(mediaPreviewUrl);
  mediaPreviewUrl = null;
}

    } catch (error) {
      console.error(error);
      alert(error.message);
    }
  });
}

function loadCommunityPosts() {
  if (unsubscribePosts) {
    unsubscribePosts();
  }

  const q = query(
    collection(db, "communityPosts"),
    orderBy("createdAt", "desc")
  );

  unsubscribePosts = onSnapshot(q, (snapshot) => {
    communityFeed.innerHTML = "";

    if (snapshot.empty) {
      communityFeed.innerHTML =
        "<p>No posts yet. Be the first to share an update.</p>";
      return;
    }

    snapshot.forEach((docSnap) => {
      const post = docSnap.data();
      const postId = docSnap.id;

      if (post.hidden === true) {
        return;
      }

      const likes = post.likes || [];
      const hasLiked = likes.includes(currentUser.uid);

      const profileImage =
        post.profileImage &&
        post.profileImage.startsWith("http")
          ? post.profileImage
          : "../assets/images/avatar-placeholder.png";

      const mediaHtml = post.mediaUrl
        ? post.mediaType === "video"
          ? `<video class="feed-image" controls src="${post.mediaUrl}"></video>`
          : `<img class="feed-image" src="${post.mediaUrl}" alt="Post media">`
        : "";

      const article = document.createElement("article");
      article.classList.add("feed-card");

      article.innerHTML = `
        <div class="feed-header">
          <img
            src="${profileImage}"
            alt="${post.name || "User"}"
            onerror="this.src='../assets/images/avatar-placeholder.png'"
          >

          <div>
            <h3>
              <a href="/profile?user=${post.userId}">
                ${post.name || "TalentGoldPlus User"}
              </a>
            </h3>
            <p>${post.role || "Member"} • Just now</p>
          </div>
        </div>

        <p class="feed-text">
          ${post.text || ""}
        </p>

        ${mediaHtml}

        <div class="feed-actions">
          <button
            type="button"
            class="feed-action-btn like-btn ${hasLiked ? "liked" : ""}"
            data-post-id="${postId}"
            data-liked="${hasLiked}"
          >
            ❤️ ${hasLiked ? "Liked" : "Like"} (${likes.length})
          </button>

          <button
            type="button"
            class="feed-action-btn comment-toggle-btn"
            data-post-id="${postId}"
          >
            💬 Comment
          </button>

          <button
            type="button"
            class="feed-action-btn share-post-btn"
            data-post-id="${postId}"
            data-post-text="${post.text || ""}"
          >
            ↗️ Share
          </button>

          <button
            type="button"
            class="feed-action-btn report-post-btn"
            data-post-id="${postId}"
            data-post-text="${post.text || ""}"
            data-post-author="${post.name || ""}"
            data-post-media="${post.mediaUrl || ""}"
          >
            🚩 Report
          </button>
        </div>

        <div class="comments-section" id="comments-${postId}">
          <div class="comments-list"></div>

          <form class="comment-form" data-post-id="${postId}">
            <input
              type="text"
              placeholder="Write a comment..."
              required
            >

            <button type="submit">
              Post
            </button>
          </form>
        </div>
      `;

      communityFeed.appendChild(article);
    });

    attachPostEvents();
  });
}

function attachPostEvents() {
  document.querySelectorAll(".like-btn").forEach((button) => {
    button.addEventListener("click", async () => {
      const postId = button.dataset.postId;
      const liked = button.dataset.liked === "true";

      const postRef = doc(db, "communityPosts", postId);

      if (liked) {
        await updateDoc(postRef, {
          likes: arrayRemove(currentUser.uid)
        });
      } else {
        await updateDoc(postRef, {
          likes: arrayUnion(currentUser.uid)
        });
      }
    });
  });

  document.querySelectorAll(".comment-form").forEach((form) => {
    form.addEventListener("submit", async (e) => {
      e.preventDefault();

      const postId = form.dataset.postId;
      const input = form.querySelector("input");
      const comment = input.value.trim();

      if (!comment) return;

      await addDoc(
        collection(db, "communityPosts", postId, "comments"),
        {
          userId: currentUser.uid,
          name:
            currentUserData?.fullName ||
            currentUserData?.name ||
            "User",
          profileImage: currentUserData?.profileImage || "",
          comment,
          createdAt: serverTimestamp()
        }
      );

      input.value = "";
      loadComments(postId);
    });
  });

  document.querySelectorAll(".comment-toggle-btn").forEach((button) => {
    button.addEventListener("click", async () => {
      const postId = button.dataset.postId;
      await loadComments(postId);
    });
  });
}

async function loadComments(postId) {
  const commentsContainer =
    document.querySelector(`#comments-${postId} .comments-list`);

  if (!commentsContainer) return;

  const commentsQuery =
    query(
      collection(db, "communityPosts", postId, "comments"),
      orderBy("createdAt", "asc")
    );

  const commentsSnapshot =
    await getDocs(commentsQuery);

  commentsContainer.innerHTML = "";

  if (commentsSnapshot.empty) {
    commentsContainer.innerHTML =
      "<p class='no-comments'>No comments yet.</p>";
    return;
  }

  commentsSnapshot.forEach((commentDoc) => {
    const comment = commentDoc.data();

    commentsContainer.innerHTML += `
      <div class="comment-item">
        <strong>${comment.name || "User"}</strong>
        <p>${comment.comment}</p>
      </div>
    `;
  });
}
