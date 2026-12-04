import React, { useState, useEffect } from "react";
import "./LazyImage.css";

/**
 * Lazy-loaded image with explicit width/height and a blurred placeholder
 * to avoid cumulative layout shift (CLS) on slow connections.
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
  const [resolvedSrc, setResolvedSrc] = useState(src || fallbackSrc);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setResolvedSrc(src || fallbackSrc);
    setLoaded(false);
  }, [src, fallbackSrc]);

  const handleLoad = () => {
    setLoaded(true);
  };

  const handleError = (e) => {
    if (fallbackSrc && resolvedSrc !== fallbackSrc) {
      setResolvedSrc(fallbackSrc);
    } else {
      setLoaded(true);
    }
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
      <span className="zc-lazy-image-placeholder" aria-hidden="true" />
      <img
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
