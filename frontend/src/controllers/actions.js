export const uploadImage = async (imageSrc) => {
  const data = new FormData();
  data.append("file", imageSrc);
  console.log(data.get("file"));

  const res = await fetch("upload", {
    method: "put",
    body: data,
  });
  return await res.json();
};

// Backward compatible wrapper used by the old flow.
export const UploadImage = (imageSrc, navigate) => {
  uploadImage(imageSrc)
    .then((data) => {
      if (data.error) {
        console.log("Please add a photograph");
      } else {
        navigate("/form", { state: { data } });
        console.log(data);
      }
    })
    .catch((err) => {
      console.log(err.message);
    });
};

export const putForm = (features, currType, currTone, navigate) => {
  console.log(features, currType, currTone, navigate);
  fetch("/recommend", {
    method: "put",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      features: features,
      type: currType,
      tone: currTone,
    }),
  })
    .then((res) => res.json())
    .then((data) => {
      if (data.error) {
        console.log("Error");
      } else {
        navigate("/recs", { state: { data } });
        console.log(data);
      }
    })
    .catch((err) => {
      console.log(err);
    });
};
