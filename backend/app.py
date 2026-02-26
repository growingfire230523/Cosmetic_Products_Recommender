import os
from pathlib import Path
import threading
from typing import Any, Dict, Optional
import numpy as np
import pandas as pd
from PIL import Image
import tensorflow as tf

import keras

# Use these instead of tensorflow.keras.preprocessing.*
from keras.utils import load_img, img_to_array

from models.skin_tone.skin_tone_knn import identify_skin_tone
from flask import Flask, request
from flask_restful import Api, Resource, reqparse, abort
import werkzeug
from models.recommender.rec import recs_essentials, makeup_recommendation
import base64
from io import BytesIO

app = Flask(__name__)
api = Api(app)

class_names1 = ['Dry_skin', 'Normal_skin', 'Oil_skin']
class_names2 = ['Low', 'Moderate', 'Severe']
skin_tone_dataset = 'models/skin_tone/skin_tone_dataset.csv'


def _pick_savedmodel_signature(model_dir: Path) -> str:
    pb_path = model_dir / 'saved_model.pb'
    if pb_path.exists():
        try:
            from tensorflow.core.protobuf import saved_model_pb2

            sm = saved_model_pb2.SavedModel()
            sm.ParseFromString(pb_path.read_bytes())
            if sm.meta_graphs:
                signature_defs = sm.meta_graphs[0].signature_def
                if 'serving_default' in signature_defs:
                    return 'serving_default'

                keys = [k for k in signature_defs.keys() if not k.startswith('__')]
                if keys:
                    return keys[0]
        except Exception:
            pass
    return 'serving_default'


class _TF1SavedModelPredictor:
    def __init__(self, model_dir: Path, signature_name: str):
        from tensorflow.core.protobuf import saved_model_pb2

        self._lock = threading.Lock()
        self._graph = tf.Graph()
        self._sess = tf.compat.v1.Session(graph=self._graph)

        pb_path = model_dir / 'saved_model.pb'
        if not pb_path.exists():
            raise FileNotFoundError(f"Missing saved_model.pb in '{model_dir}'")

        sm = saved_model_pb2.SavedModel()
        sm.ParseFromString(pb_path.read_bytes())
        if not sm.meta_graphs:
            raise ValueError(f"SavedModel at '{model_dir}' has no meta_graphs")

        signature_defs = sm.meta_graphs[0].signature_def
        if signature_name not in signature_defs:
            available = list(signature_defs.keys())
            raise ValueError(
                f"Signature '{signature_name}' not found in SavedModel '{model_dir}'. "
                f"Available: {available}"
            )

        self._signature = signature_defs[signature_name]

        with self._graph.as_default():
            tf.compat.v1.saved_model.loader.load(
                self._sess,
                [tf.saved_model.SERVING],
                str(model_dir),
            )

            self._inputs = {
                k: self._graph.get_tensor_by_name(tensor_info.name)
                for k, tensor_info in self._signature.inputs.items()
            }
            self._outputs = {
                k: self._graph.get_tensor_by_name(tensor_info.name)
                for k, tensor_info in self._signature.outputs.items()
            }

    def predict(self, x: Any) -> np.ndarray:
        if isinstance(x, dict):
            feed = {self._inputs[k]: v for k, v in x.items()}
        else:
            if len(self._inputs) != 1:
                raise ValueError(
                    f"SavedModel expects inputs {list(self._inputs.keys())}, "
                    "but a single unnamed tensor was provided."
                )
            input_tensor = next(iter(self._inputs.values()))
            feed = {input_tensor: x}

        fetches = list(self._outputs.values())
        with self._lock:
            results = self._sess.run(fetches, feed_dict=feed)

        if len(results) == 1:
            return np.asarray(results[0])
        return np.asarray(results)


def _load_any_model(model_path: str):
    p = Path(model_path)
    if p.is_dir():
        signature_name = _pick_savedmodel_signature(p)
        return _TF1SavedModelPredictor(p, signature_name=signature_name)

    suffix = p.suffix.lower()
    if suffix in {'.keras', '.h5', '.hdf5'}:
        return keras.saving.load_model(str(p))

    # Fallback: try Keras loader for any other file path.
    return keras.saving.load_model(str(p))


def get_model():
    global model1, model2
    model1 = _load_any_model('./models/skin_model')
    print('Model 1 loaded')
    model2 = _load_any_model('./models/acne_model')
    print("Model 2 loaded!")


def load_image(img_path):
    img = load_img(img_path, target_size=(224, 224))
    # (height, width, channels)
    img_tensor = img_to_array(img)
    # (1, height, width, channels), add a dimension because the model expects this shape: (batch_size, height, width, channels)
    img_tensor = np.expand_dims(img_tensor, axis=0)
    # imshow expects values in the range [0, 1]
    img_tensor /= 255.
    return img_tensor


def prediction_skin(img_path):
    new_image = load_image(img_path)
    pred1 = model1.predict(new_image)
    # print(pred1)
    if len(pred1[0]) > 1:
        pred_class1 = class_names1[tf.argmax(pred1[0])]
    else:
        pred_class1 = class_names1[int(tf.round(pred1[0]))]
    return pred_class1


def prediction_acne(img_path):
    new_image = load_image(img_path)
    pred2 = model2.predict(new_image)
    # print(pred2)
    if len(pred2[0]) > 1:
        pred_class2 = class_names2[tf.argmax(pred2[0])]
    else:
        pred_class2 = class_names2[int(tf.round(pred2[0]))]
    return pred_class2


get_model()


img_put_args = reqparse.RequestParser()
img_put_args.add_argument(
    "file", help="Please provide a valid image file", required=True)


rec_args = reqparse.RequestParser()

rec_args.add_argument(
    "tone", type=int, help="Argument required", required=True)
rec_args.add_argument(
    "type", type=str, help="Argument required", required=True)
rec_args.add_argument("features", type=dict,
                      help="Argument required", required=True)


class Recommendation(Resource):
    def put(self):
        args = rec_args.parse_args()
        print(args)
        features = args['features']
        tone = args['tone']
        skin_type = args['type'].lower()
        skin_tone = 'light to medium'
        if tone <= 2:
            skin_tone = 'fair to light'
        elif tone >= 4:
            skin_tone = 'medium to dark'
        print(f"{skin_tone}, {skin_type}")
        fv = []
        for key, value in features.items():
            # if key == 'skin type':
            #     skin_type = key
            # elif key == 'skin tone':
            #     skin_tone = key
            #     continue
            fv.append(int(value))

        general = recs_essentials(fv, None)

        makeup = makeup_recommendation(skin_tone, skin_type)
        return {'general': general, 'makeup': makeup}


class SkinMetrics(Resource):
    def put(self):
        args = img_put_args.parse_args()
        print()
        print(args)
        print()
        file = args['file']
        starter = file.find(',')
        image_data = file[starter+1:]
        print()
        print(image_data)
        print()
        image_data = bytes(image_data, encoding="ascii")
        im = Image.open(BytesIO(base64.b64decode(image_data+b'==')))

        filename = 'image.png'
        file_path = os.path.join('./static', filename)
        im.save(file_path)
        skin_type = prediction_skin(file_path).split('_')[0]
        acne_type = prediction_acne(file_path)
        tone = identify_skin_tone(file_path, dataset=skin_tone_dataset)
        print(skin_type)
        print(acne_type)
        print(tone)

        return {'type': skin_type, 'tone': str(tone), 'acne': acne_type}, 200


api.add_resource(SkinMetrics, "/upload")
api.add_resource(Recommendation, "/recommend")


# @app.route("/", methods=['GET', 'POST'])
# def home():
#     return render_template('home.html')

# @app.route("/predict", methods = ['GET','POST'])
# def predict():
#     if request.method == 'POST':
#         file = request.files['file']
#         filename = file.filename
#         file_path = os.path.join('./static',filename)                       #slashes should be handeled properly
#         file.save(file_path)
#         skin_type = prediction_skin(file_path)
#         acne_type = prediction_acne(file_path)
#         print(skin_type)
#         print(acne_type)
#         return skin_type, acne_type

if __name__ == "__main__":
    app.run(debug=False)
