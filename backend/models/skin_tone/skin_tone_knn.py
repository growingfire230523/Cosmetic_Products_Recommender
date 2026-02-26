"""
To classify the input skin into one of the 6 skin tones
"""
import pandas as pd
import os
from sklearn.neighbors import KNeighborsClassifier
from models.skin_tone.skin_detection import skin_detection

def identify_skin_tone(image_path, dataset):
    mean_color_values = skin_detection(image_path)
    df = pd.read_csv(dataset)

    # Hue (H) is very sensitive to white balance / warm indoor lighting.
    # Using only chrominance (Cr, Cb) tends to be much more stable.
    if {'Cr', 'Cb'}.issubset(df.columns):
        X = df[['Cr', 'Cb']].values
    else:
        # Fallback: assume columns are [Type, H, Cr, Cb]
        X = df.iloc[:, [2, 3]].values

    y = df.iloc[:, 0].values

    classifier = KNeighborsClassifier(
        n_neighbors=5,
        metric='minkowski',
        p=2,
        weights='distance',
    )
    classifier.fit(X, y)

    # skin_detection returns [H, Cr, Cb] -> keep only [Cr, Cb]
    if hasattr(mean_color_values, '__len__') and len(mean_color_values) >= 3:
        X_test = [[mean_color_values[1], mean_color_values[2]]]
    else:
        X_test = [mean_color_values]
    y_pred = classifier.predict(X_test)
    return y_pred[0]
