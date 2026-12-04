import React, { useState, useEffect, useRef } from "react";
import "./LazyImage.css";

const isDefaultOrEmptySrc = (src, fallbackSrc) => {
  if (!src || typeof src !== "string") return true;
  const trimmed = src.trim();
  if (!trimmed) return true;
  if (fallbackSrc && trimmed === fallbackSrc) return true;
  if (trimmed.endsWith("/Icons/unknown.png")) return true;
  return false;
};

/**
 * Lazy-loaded image with explicit width/height and a blurred placeholder
 * while a real image URL is loading. Default/missing avatars render sharp
 * immediately without any blur or shimmer.
 */
const LazyImage = ({
  src,
  alt = "",
  width,
  height,
  className = "",
  wrapperClassName = "",
  circle = false,
  eager = false,
  fallbackSrc = "/Icons/unknown.png",
  style = {},
  onError,
  ...rest
}) => {
  const isDefault = isDefaultOrEmptySrc(src, fallbackSrc);
  const [resolvedSrc, setResolvedSrc] = useState(isDefault ? fallbackSrc : src);
  const [loaded, setLoaded] = useState(isDefault);
  const imgRef = useRef(null);

  useEffect(() => {
    const nextIsDefault = isDefaultOrEmptySrc(src, fallbackSrc);
    const nextSrc = nextIsDefault ? fallbackSrc : src;
    setResolvedSrc(nextSrc);

    if (nextIsDefault) {
      setLoaded(true);
      return;
    }

    if (imgRef.current && imgRef.current.complete && imgRef.current.naturalWidth > 0) {
      setLoaded(true);
    } else {
      setLoaded(false);
    }
  }, [src, fallbackSrc]);

  const handleLoad = () => {
    setLoaded(true);
  };

  const handleError = (e) => {
    if (fallbackSrc && resolvedSrc !== fallbackSrc) {
      setResolvedSrc(fallbackSrc);
    }
    setLoaded(true);
    if (typeof onError === "function") {
      onError(e);
    }
  };

  const dimensionStyle = {
    ...(width ? { width: typeof width === "number" ? `${width}px` : width } : {}),
    ...(height ? { height: typeof height === "number" ? `${height}px` : height } : {}),
  };

  return (
    <span
      className={`zc-lazy-image-wrap ${circle ? "zc-lazy-image-wrap--circle" : ""} ${
        loaded ? "is-loaded" : ""
      } ${wrapperClassName}`.trim()}
      style={dimensionStyle}
    >
      {!loaded && <span className="zc-lazy-image-placeholder" aria-hidden="true" />}
      <img
        ref={imgRef}
        src={resolvedSrc}
        alt={alt}
        width={width}
        height={height}
        loading={eager ? "eager" : "lazy"}
        decoding="async"
        className={`zc-lazy-image-img ${className}`.trim()}
        style={style}
        onLoad={handleLoad}
        onError={handleError}
        {...rest}
      />
    </span>
  );
};

export default LazyImage;
